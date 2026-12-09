// SPDX-License-Identifier: GPL-3.0-or-later

//! The store on the file system (docs/adr/0006-storage.md, section 3): one
//! file per key under a root folder, with the three guarantees the storage
//! layer relies on.
//!
//! - `write` is atomic per key: the bytes go to a temporary file next to the
//!   key's, which is flushed and then renamed over it, and the folder is
//!   flushed (Unix). A reader sees the old bytes or the new ones, also when
//!   the program stops in the middle.
//! - `create` writes a temporary file, flushes it, and makes a hard link to
//!   the key's name, which fails if the name exists. Where the file system has
//!   no hard links (FAT and exFAT, as on many USB sticks), it creates the file
//!   with `create_new`, which is atomic for the check but not for the bytes.
//! - A write that has returned has been flushed to the disk, as far as the
//!   operating system tells.
//!
//! A key `doc/abc/info` is the file `doc/abc/info.k` under the root: the
//! suffix keeps a key's file apart from a folder of the same name, and
//! temporary files (`*.tmp-*`) out of the listing.
//!
//! Assets of any size (a video) are written a piece at a time: `begin`
//! makes a temporary file next to the key's, `append` adds a piece, and
//! `commit` flushes it and links it to the key's name as `create` does, so
//! the value appears whole or not at all. A program that stops in between
//! leaves only a temporary file, which a later start removes. They are read
//! a piece at a time too (`size`, `read_range`).
//!
//! An asset in a file the user opens is copied into the store by the program
//! itself, not through the page (`append_from_file`): its SHA-256 and CRC-32
//! are made in the same pass, and `commit_checked` makes the key only if the
//! SHA-256 is the asset's id (docs/adr/0067-saving-and-opening-in-pieces.md).

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use sha2::{Digest, Sha256};

/// The suffix of a key's file.
const KEY_SUFFIX: &str = ".k";
/// The marker of a temporary file; what follows it makes the name unique.
const TEMP_MARK: &str = ".tmp-";

pub struct Store {
    root: PathBuf,
    /// Writes in pieces that have begun and not ended, by their number.
    pieces: Mutex<HashMap<u64, Pieces>>,
}

/// A write in pieces: the temporary file and the key's file.
struct Pieces {
    key: String,
    temp: PathBuf,
    path: PathBuf,
    file: File,
    /// What was copied from a file so far, hashed (`append_from_file`).
    hashes: Option<Hashes>,
}

/// The SHA-256 and CRC-32 of bytes as they pass, and how many there were.
pub struct Hashes {
    sha: Sha256,
    crc: crc32fast::Hasher,
    length: u64,
}

impl Hashes {
    pub fn new() -> Hashes {
        Hashes {
            sha: Sha256::new(),
            crc: crc32fast::Hasher::new(),
            length: 0,
        }
    }

    /// How many bytes have passed.
    pub fn length(&self) -> u64 {
        self.length
    }

    pub fn update(&mut self, bytes: &[u8]) {
        self.sha.update(bytes);
        self.crc.update(bytes);
        self.length += bytes.len() as u64;
    }

    /// The content address ("sha256-" and the hex digest) and the CRC-32.
    pub fn finish(self) -> (String, u32) {
        let mut id = String::from("sha256-");
        for byte in self.sha.finalize().iter() {
            id.push_str(&format!("{byte:02x}"));
        }
        (id, self.crc.finalize())
    }
}

impl Default for Hashes {
    fn default() -> Self {
        Hashes::new()
    }
}

/// What `commit_checked` did.
#[derive(Debug, PartialEq, Eq)]
pub enum Checked {
    /// The key was made; the bytes have this CRC-32.
    Made { crc32: u32 },
    /// The key was there already (the same content: the key is its id).
    Exists,
    /// The bytes are not those the id names: nothing was made.
    Damaged,
}

/// How many bytes are read from a file at a time when one is copied (1 MiB).
const COPY_BUFFER: usize = 1024 * 1024;

/// Copies the bytes from `start` up to `end` of `from` to `to`, giving each
/// piece to `seen` as well. An error if `from` ends before `end`.
pub fn copy_range(
    from: &mut File,
    start: u64,
    end: u64,
    to: &mut impl Write,
    mut seen: impl FnMut(&[u8]),
) -> io::Result<()> {
    from.seek(SeekFrom::Start(start))?;
    let mut buffer = vec![0u8; COPY_BUFFER];
    let mut left = end.saturating_sub(start);
    while left > 0 {
        let want = left.min(COPY_BUFFER as u64) as usize;
        let got = from.read(&mut buffer[..want])?;
        if got == 0 {
            return Err(io::Error::new(
                ErrorKind::UnexpectedEof,
                "the file ended before the part did",
            ));
        }
        to.write_all(&buffer[..got])?;
        seen(&buffer[..got]);
        left -= got as u64;
    }
    Ok(())
}

/// Numbers of writes in pieces, unique within the program.
static NEXT_PIECES: AtomicU64 = AtomicU64::new(1);

/// The most bytes one `read_range` gives (64 MiB): more is a mistake of the
/// caller, which reads a few MiB at a time.
const MAX_RANGE: u64 = 64 * 1024 * 1024;

/// A key as the storage layer makes them: segments of `[a-z0-9_.-]` joined
/// by `/`, at most 200 characters, no segment "." or "..".
pub fn check_key(key: &str) -> Result<(), String> {
    let ok = !key.is_empty()
        && key.len() <= 200
        && key.split('/').all(|segment| {
            !segment.is_empty()
                && segment != "."
                && segment != ".."
                && segment.bytes().all(|b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'.' | b'-')
                })
        });
    if ok {
        Ok(())
    } else {
        Err(format!("invalid key: {key:?}"))
    }
}

/// A name for a temporary file next to `path`, unique within this process
/// and, with the process id, among processes.
pub fn temp_path(path: &Path) -> PathBuf {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(format!("{TEMP_MARK}{}-{n}", std::process::id()));
    path.with_file_name(name)
}

/// Flushes a folder's entries (a rename or a new link in it) to the disk.
/// Windows cannot open a folder for that; NTFS journals its metadata.
pub(crate) fn sync_dir(dir: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        File::open(dir)?.sync_all()?;
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
    }
    Ok(())
}

/// Writes `bytes` to a new file at `path` and flushes it.
fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// Renames `from` over `to`. On Windows a rename fails while another handle
/// has the file open (a read in progress); it is tried again for a while.
pub(crate) fn rename_over(from: &Path, to: &Path) -> io::Result<()> {
    let mut tries = 0;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if cfg!(windows) && e.kind() == ErrorKind::PermissionDenied && tries < 50 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            Err(e) => return Err(e),
        }
    }
}

/// Replaces the file at `path` with `bytes`, atomically: a temporary file
/// next to it, flushed, renamed over it, and the folder flushed. If anything
/// fails, the file is as it was, and the temporary file is removed.
pub fn replace_file(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temp = temp_path(path);
    let result = write_new(&temp, bytes).and_then(|()| rename_over(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result?;
    if let Some(dir) = path.parent() {
        sync_dir(dir)?;
    }
    Ok(())
}

/// Replaces a file of the user's as `replace_file` does, keeping what the
/// user set up: a symbolic link is followed (the file it points to is
/// replaced, the link stays), and the file keeps its permissions.
pub fn replace_user_file(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let real = match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => fs::canonicalize(path)?,
        _ => path.to_path_buf(),
    };
    let permissions = fs::metadata(&real).ok().map(|m| m.permissions());
    let temp = temp_path(&real);
    let result = write_new(&temp, bytes)
        .and_then(|()| match &permissions {
            Some(p) => fs::set_permissions(&temp, p.clone()),
            None => Ok(()),
        })
        .and_then(|()| rename_over(&temp, &real));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result?;
    if let Some(dir) = real.parent() {
        sync_dir(dir)?;
    }
    Ok(())
}

/// How old a temporary file must be before a start removes it: older than
/// any write in progress, so that a second program that started without the
/// single-instance check (no session bus on Linux) does not remove a file the
/// first is writing.
const TEMP_MAX_AGE: Duration = Duration::from_secs(600);

impl Store {
    /// The store in `root`, made if missing. Temporary files that a stopped
    /// program left are removed: one program runs at a time (the app is one
    /// instance), so none of them is being written.
    pub fn open(root: PathBuf) -> io::Result<Store> {
        Store::open_tidying(root, TEMP_MAX_AGE)
    }

    /// As `open`, removing temporary files older than `age`.
    pub fn open_tidying(root: PathBuf, age: Duration) -> io::Result<Store> {
        fs::create_dir_all(&root)?;
        let store = Store::at(root);
        store.remove_temporaries(&store.root.clone(), age)?;
        Ok(store)
    }

    /// The store in `root`, as it is: nothing made, nothing removed.
    fn at(root: PathBuf) -> Store {
        Store {
            root,
            pieces: Mutex::new(HashMap::new()),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn remove_temporaries(&self, dir: &Path, age: Duration) -> io::Result<()> {
        let now = SystemTime::now();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if entry.file_type()?.is_dir() {
                self.remove_temporaries(&path, age)?;
            } else if path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.contains(TEMP_MARK))
            {
                let old = entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| now.duration_since(t).ok())
                    .is_none_or(|d| d >= age);
                if old {
                    let _ = fs::remove_file(&path);
                }
            }
        }
        Ok(())
    }

    fn path(&self, key: &str) -> Result<PathBuf, String> {
        check_key(key)?;
        let mut path = self.root.clone();
        let mut segments = key.split('/').peekable();
        while let Some(segment) = segments.next() {
            if segments.peek().is_some() {
                path.push(segment);
            } else {
                path.push(format!("{segment}{KEY_SUFFIX}"));
            }
        }
        Ok(path)
    }

    /// The key's bytes, or None if it is absent.
    pub fn read(&self, key: &str) -> Result<Option<Vec<u8>>, String> {
        let path = self.path(key)?;
        match fs::read(&path) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("read {key}: {e}")),
        }
    }

    /// The keys that start with `prefix`, sorted (keys are ASCII, so by
    /// bytes is by UTF-16 code units, as the layer asks).
    pub fn list(&self, prefix: &str) -> Result<Vec<String>, String> {
        let mut out = Vec::new();
        // Only the folders the prefix can reach are read.
        let (dir, base) = match prefix.rfind('/') {
            Some(i) => (&prefix[..i], &prefix[..=i]),
            None => ("", ""),
        };
        let mut start = self.root.clone();
        if !dir.is_empty() {
            for segment in dir.split('/') {
                if segment.is_empty() || segment == "." || segment == ".." {
                    return Ok(out);
                }
                start.push(segment);
            }
        }
        collect(&start, base, prefix, &mut out).map_err(|e| format!("list {prefix}: {e}"))?;
        out.sort();
        Ok(out)
    }

    pub fn write(&self, key: &str, bytes: &[u8]) -> Result<(), String> {
        let path = self.path(key)?;
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|e| format!("write {key}: {e}"))?;
        }
        replace_file(&path, bytes).map_err(|e| format!("write {key}: {e}"))
    }

    /// Writes the key if it is absent; false (changing nothing) if present.
    pub fn create(&self, key: &str, bytes: &[u8]) -> Result<bool, String> {
        let path = self.path(key)?;
        let dir = path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| self.root.clone());
        fs::create_dir_all(&dir).map_err(|e| format!("create {key}: {e}"))?;
        if path.exists() {
            return Ok(false);
        }
        let temp = temp_path(&path);
        write_new(&temp, bytes).map_err(|e| {
            let _ = fs::remove_file(&temp);
            format!("create {key}: {e}")
        })?;
        link_new(&temp, &path, &dir, |target| write_new(target, bytes))
            .map_err(|e| format!("create {key}: {e}"))
    }

    /// The number of bytes under the key, without reading them; None if absent.
    pub fn size(&self, key: &str) -> Result<Option<u64>, String> {
        let path = self.path(key)?;
        match fs::metadata(&path) {
            Ok(meta) => Ok(Some(meta.len())),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("size {key}: {e}")),
        }
    }

    /// The bytes from `start` up to (not including) `end` under the key, fewer
    /// if the value is shorter; None if absent.
    pub fn read_range(&self, key: &str, start: u64, end: u64) -> Result<Option<Vec<u8>>, String> {
        let path = self.path(key)?;
        if end.saturating_sub(start) > MAX_RANGE {
            return Err(format!(
                "read {key}: a range of more than {MAX_RANGE} bytes"
            ));
        }
        let mut file = match File::open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("read {key}: {e}")),
        };
        let mut out = Vec::new();
        if end > start {
            file.seek(SeekFrom::Start(start))
                .and_then(|_| file.take(end - start).read_to_end(&mut out))
                .map_err(|e| format!("read {key}: {e}"))?;
        }
        Ok(Some(out))
    }

    /// Begins writing the key a piece at a time, if it is absent: the number
    /// of the write, or None (changing nothing) if the key is present.
    pub fn begin(&self, key: &str) -> Result<Option<u64>, String> {
        let path = self.path(key)?;
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|e| format!("create {key}: {e}"))?;
        }
        if path.exists() {
            return Ok(None);
        }
        let temp = temp_path(&path);
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| format!("create {key}: {e}"))?;
        let number = NEXT_PIECES.fetch_add(1, Ordering::Relaxed);
        self.pieces.lock().map_err(|e| e.to_string())?.insert(
            number,
            Pieces {
                key: key.to_string(),
                temp,
                path,
                file,
                hashes: None,
            },
        );
        Ok(Some(number))
    }

    /// Adds a piece to a write begun with `begin`. On failure the write is
    /// given up (its temporary file removed).
    pub fn append(&self, number: u64, bytes: &[u8]) -> Result<(), String> {
        let mut pieces = self.pieces.lock().map_err(|e| e.to_string())?;
        let write = pieces
            .get_mut(&number)
            .ok_or_else(|| format!("no write {number}"))?;
        if let Err(e) = write.file.write_all(bytes) {
            let message = format!("create {}: {e}", write.key);
            if let Some(gone) = pieces.remove(&number) {
                let _ = fs::remove_file(&gone.temp);
            }
            return Err(message);
        }
        Ok(())
    }

    /// Adds the asset's bytes from `start` up to `end` to a write begun with
    /// `begin`, from the file at `source`, where the asset begins at `at`;
    /// hashes them as they pass. The parts of one write must follow each
    /// other from the asset's first byte. On failure
    /// the write is given up. One write's calls come one after another (the
    /// page waits for each), so the write is taken out while the bytes are
    /// copied, and other writes need not wait.
    pub fn append_from_file(
        &self,
        number: u64,
        source: &Path,
        at: u64,
        start: u64,
        end: u64,
    ) -> Result<(), String> {
        let mut write = self
            .pieces
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&number)
            .ok_or_else(|| format!("no write {number}"))?;
        let Pieces {
            key, file, hashes, ..
        } = &mut write;
        let hashes = hashes.get_or_insert_with(Hashes::new);
        let result = if hashes.length != start || end < start {
            Err(format!(
                "create {key}: a part from {start}, after {} bytes",
                hashes.length
            ))
        } else {
            File::open(source)
                .and_then(|mut from| {
                    copy_range(&mut from, at + start, at + end, file, |bytes| {
                        hashes.update(bytes)
                    })
                })
                .map_err(|e| format!("create {key}: {e}"))
        };
        match result {
            Ok(()) => {
                self.pieces
                    .lock()
                    .map_err(|e| e.to_string())?
                    .insert(number, write);
                Ok(())
            }
            Err(message) => {
                drop(write.file);
                let _ = fs::remove_file(&write.temp);
                Err(message)
            }
        }
    }

    /// Copies the asset under `from` to `to`, a piece at a time, checking it
    /// against its id as it passes: what `commit_checked` says, and its size;
    /// None if `from` is absent. For a copy of a presentation in the store
    /// (a version, a template), whose assets the page need not hold.
    pub fn copy_checked(
        &self,
        from: &str,
        to: &str,
        id: &str,
    ) -> Result<Option<(Checked, u64)>, String> {
        let source = self.path(from)?;
        let size = match fs::metadata(&source) {
            Ok(meta) => meta.len(),
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("read {from}: {e}")),
        };
        let Some(number) = self.begin(to)? else {
            return Ok(Some((Checked::Exists, size)));
        };
        self.append_from_file(number, &source, 0, 0, size)?;
        Ok(Some((self.commit_checked(number, id)?, size)))
    }

    /// Ends a write made with `append_from_file`: if the bytes' SHA-256 is
    /// `id`, as `commit` does; if not, gives it up (nothing is made).
    pub fn commit_checked(&self, number: u64, id: &str) -> Result<Checked, String> {
        let mut write = self
            .pieces
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&number)
            .ok_or_else(|| format!("no write {number}"))?;
        let (made_id, crc32) = write.hashes.take().unwrap_or_default().finish();
        if made_id != id {
            drop(write.file);
            let _ = fs::remove_file(&write.temp);
            return Ok(Checked::Damaged);
        }
        Ok(if self.finish(write)? {
            Checked::Made { crc32 }
        } else {
            Checked::Exists
        })
    }

    /// Ends a write begun with `begin`: flushes it and links it to the key's
    /// name, which fails if the name exists. True if it was made; false
    /// (changing nothing) if the key was made meanwhile.
    pub fn commit(&self, number: u64) -> Result<bool, String> {
        let write = self
            .pieces
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&number)
            .ok_or_else(|| format!("no write {number}"))?;
        self.finish(write)
    }

    fn finish(&self, write: Pieces) -> Result<bool, String> {
        let Pieces {
            key,
            temp,
            path,
            file,
            ..
        } = write;
        let dir = path
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| self.root.clone());
        if let Err(e) = file.sync_all() {
            let _ = fs::remove_file(&temp);
            return Err(format!("create {key}: {e}"));
        }
        drop(file);
        link_new(&temp, &path, &dir, |target| {
            let mut from = File::open(&temp)?;
            let mut to = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(target)?;
            io::copy(&mut from, &mut to)?;
            to.sync_all()
        })
        .map_err(|e| format!("create {key}: {e}"))
    }

    /// Gives up a write begun with `begin`; nothing of it stays.
    pub fn abort(&self, number: u64) {
        if let Ok(mut pieces) = self.pieces.lock() {
            if let Some(gone) = pieces.remove(&number) {
                drop(gone.file);
                let _ = fs::remove_file(&gone.temp);
            }
        }
    }

    /// Where the key's file is, if it is there (a video or a sound played
    /// from the disk, media_server.rs).
    pub fn existing_path(&self, key: &str) -> Result<Option<PathBuf>, String> {
        let path = self.path(key)?;
        Ok(path.is_file().then_some(path))
    }

    /// The key's file, open for reading; None if it is absent.
    pub fn open_key(&self, key: &str) -> Result<Option<File>, String> {
        let path = self.path(key)?;
        match File::open(&path) {
            Ok(file) => Ok(Some(file)),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("read {key}: {e}")),
        }
    }

    pub fn remove(&self, keys: &[String]) -> Result<(), String> {
        let mut dirs = Vec::new();
        for key in keys {
            let path = self.path(key)?;
            match fs::remove_file(&path) {
                Ok(()) => {}
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => return Err(format!("remove {key}: {e}")),
            }
            if let Some(dir) = path.parent() {
                if !dirs.iter().any(|d: &PathBuf| d == dir) {
                    dirs.push(dir.to_path_buf());
                }
            }
        }
        for dir in dirs {
            // Folders left empty go, up to the root; a folder in use stays.
            let mut at = dir;
            while at != self.root && fs::remove_dir(&at).is_ok() {
                match at.parent() {
                    Some(parent) => at = parent.to_path_buf(),
                    None => break,
                }
            }
        }
        Ok(())
    }
}

/// Gives the flushed temporary file `temp` the name `path` if that name is
/// free, with a hard link, and removes `temp`. True if it was made, false if
/// the name existed. Where the file system has no hard links (FAT, exFAT),
/// `fallback` writes the name with `create_new`, which is atomic for the
/// check but not for the bytes.
fn link_new(
    temp: &Path,
    path: &Path,
    dir: &Path,
    fallback: impl FnOnce(&Path) -> io::Result<()>,
) -> io::Result<bool> {
    let linked = fs::hard_link(temp, path);
    let made = match linked {
        Ok(()) => true,
        Err(e) if e.kind() == ErrorKind::AlreadyExists => false,
        Err(_) => match fallback(path) {
            Ok(()) => true,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => false,
            Err(e) => {
                let _ = fs::remove_file(temp);
                let _ = fs::remove_file(path);
                return Err(e);
            }
        },
    };
    let _ = fs::remove_file(temp);
    if made {
        sync_dir(dir)?;
    }
    Ok(made)
}

/// Adds the keys under `dir` (whose key prefix is `base`) that start with
/// `prefix`.
fn collect(dir: &Path, base: &str, prefix: &str, out: &mut Vec<String>) -> io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if entry.file_type()?.is_dir() {
            let sub = format!("{base}{name}/");
            // Only folders that can hold keys with the prefix.
            if sub.starts_with(prefix) || prefix.starts_with(&sub) {
                collect(&entry.path(), &sub, prefix, out)?;
            }
        } else if let Some(stem) = name.strip_suffix(KEY_SUFFIX) {
            if name.contains(TEMP_MARK) {
                continue;
            }
            let key = format!("{base}{stem}");
            if key.starts_with(prefix) && check_key(&key).is_ok() {
                out.push(key);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("galatsa-store-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn keys_are_checked() {
        for good in ["a", "doc/abc/info", "doc/x/j/s1-000001", "a.b_c-d"] {
            assert!(check_key(good).is_ok(), "{good}");
        }
        for bad in [
            "", "A", "a//b", "../x", "a/../b", "a/.", "/a", "a/", "ä", "a b",
        ] {
            assert!(check_key(bad).is_err(), "{bad}");
        }
        assert!(check_key(&"a".repeat(201)).is_err());
    }

    #[test]
    fn writes_reads_lists_and_removes() {
        let store = Store::open(scratch("basic")).unwrap();
        assert_eq!(store.read("doc/a/info").unwrap(), None);
        store.write("doc/a/info", b"one").unwrap();
        store.write("doc/a/info", b"two").unwrap();
        assert_eq!(
            store.read("doc/a/info").unwrap().as_deref(),
            Some(&b"two"[..])
        );
        store.write("doc/a/cp/0001", b"c").unwrap();
        store.write("doc/b/info", b"b").unwrap();
        store.write("other", b"o").unwrap();
        // A key and a folder of the same name do not collide.
        store.write("doc/a", b"slot").unwrap();
        assert_eq!(
            store.list("doc/").unwrap(),
            vec!["doc/a", "doc/a/cp/0001", "doc/a/info", "doc/b/info"]
        );
        assert_eq!(
            store.list("doc/a/").unwrap(),
            vec!["doc/a/cp/0001", "doc/a/info"]
        );
        assert_eq!(store.list("doc/a/c").unwrap(), vec!["doc/a/cp/0001"]);
        assert_eq!(store.list("").unwrap().len(), 5);
        assert!(store.list("nothing/here/").unwrap().is_empty());
        store
            .remove(&[
                "doc/a/cp/0001".into(),
                "doc/a/info".into(),
                "missing".into(),
            ])
            .unwrap();
        assert_eq!(store.list("doc/a/").unwrap(), Vec::<String>::new());
        assert!(
            !store.root().join("doc/a/cp").exists(),
            "an empty folder goes"
        );
        fs::remove_dir_all(store.root()).unwrap();
    }

    #[test]
    fn create_writes_only_an_absent_key() {
        let store = Store::open(scratch("create")).unwrap();
        assert!(store.create("doc/a/j/s-1", b"first").unwrap());
        assert!(!store.create("doc/a/j/s-1", b"second").unwrap());
        assert_eq!(
            store.read("doc/a/j/s-1").unwrap().as_deref(),
            Some(&b"first"[..])
        );
        // No temporary file is left, and none is listed.
        let names: Vec<_> = fs::read_dir(store.root().join("doc/a/j"))
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(names, vec!["s-1.k"]);
        fs::remove_dir_all(store.root()).unwrap();
    }

    #[test]
    fn a_value_written_in_pieces_appears_whole_and_only_if_absent() {
        let store = Store::open(scratch("pieces")).unwrap();
        let key = "doc/a/a/sha256-1";
        let content: Vec<u8> = (0..10_000u32).map(|i| (i * 7) as u8).collect();
        let number = store.begin(key).unwrap().unwrap();
        for piece in content.chunks(4096) {
            store.append(number, piece).unwrap();
            // Not there until it is whole.
            assert_eq!(store.size(key).unwrap(), None);
            assert_eq!(store.list("doc/a/").unwrap(), Vec::<String>::new());
        }
        assert!(store.commit(number).unwrap());
        assert_eq!(store.size(key).unwrap(), Some(10_000));
        assert_eq!(store.read(key).unwrap().as_deref(), Some(&content[..]));
        assert_eq!(
            store.read_range(key, 4000, 4100).unwrap().as_deref(),
            Some(&content[4000..4100])
        );
        assert_eq!(
            store.read_range(key, 9990, 20_000).unwrap().as_deref(),
            Some(&content[9990..])
        );
        assert_eq!(store.read_range("doc/a/a/none", 0, 10).unwrap(), None);
        assert_eq!(store.size("doc/a/a/none").unwrap(), None);
        assert!(store.read_range(key, 0, MAX_RANGE + 1).is_err());
        // A key that is there: no write begins.
        assert_eq!(store.begin(key).unwrap(), None);
        // Two writes of one key: the first to end wins, the other changes nothing.
        let other = "doc/a/a/sha256-2";
        let first = store.begin(other).unwrap().unwrap();
        let second = store.begin(other).unwrap().unwrap();
        store.append(first, b"first").unwrap();
        store.append(second, b"second").unwrap();
        assert!(store.commit(second).unwrap());
        assert!(!store.commit(first).unwrap());
        assert_eq!(store.read(other).unwrap().as_deref(), Some(&b"second"[..]));
        // A write given up leaves nothing; nor does an ended one.
        let third = store.begin("doc/a/a/sha256-3").unwrap().unwrap();
        store.append(third, b"half").unwrap();
        store.abort(third);
        assert!(store.append(third, b"more").is_err());
        assert_eq!(store.size("doc/a/a/sha256-3").unwrap(), None);
        let names: Vec<_> = fs::read_dir(store.root().join("doc/a/a"))
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        let mut names = names;
        names.sort();
        assert_eq!(names, vec!["sha256-1.k", "sha256-2.k"]);
        fs::remove_dir_all(store.root()).unwrap();
    }

    #[test]
    fn an_asset_copied_from_a_file_is_made_only_if_it_is_what_its_id_says() {
        let store = Store::open(scratch("from-file")).unwrap();
        let file = store.root().join("Talk.galatsa");
        // An asset of 3 MiB and a bit, between other bytes, as in a file.
        let asset: Vec<u8> = (0..3 * COPY_BUFFER as u32 + 17)
            .map(|i| (i % 251) as u8)
            .collect();
        let mut bytes = b"before".to_vec();
        bytes.extend_from_slice(&asset);
        bytes.extend_from_slice(b"after");
        fs::write(&file, &bytes).unwrap();
        let mut hashes = Hashes::new();
        hashes.update(&asset);
        let (id, crc32) = hashes.finish();
        assert_eq!(crc32, crc32fast::hash(&asset));
        let key = format!("doc/a/a/{id}");
        let at = 6u64;
        let copy = |key: &str, id: &str, from: u64, parts: &[(u64, u64)]| {
            let number = store.begin(key).unwrap().unwrap();
            for (start, stop) in parts {
                store
                    .append_from_file(number, &file, from, *start, *stop)
                    .unwrap();
            }
            store.commit_checked(number, id).unwrap()
        };
        // In two parts: made, with the asset's CRC-32.
        let size = asset.len() as u64;
        assert_eq!(
            copy(&key, &id, at, &[(0, 2_000_000), (2_000_000, size)]),
            Checked::Made { crc32 }
        );
        assert_eq!(store.read(&key).unwrap().as_deref(), Some(&asset[..]));
        // One byte off: not the asset its id names; nothing is made.
        let other = "doc/a/a/sha256-other";
        assert_eq!(copy(other, &id, at + 1, &[(0, size)]), Checked::Damaged);
        assert_eq!(store.size(other).unwrap(), None);
        // A part that does not follow the last: the write is given up.
        let number = store.begin(other).unwrap().unwrap();
        store.append_from_file(number, &file, at, 0, 10).unwrap();
        assert!(store.append_from_file(number, &file, at, 20, 30).is_err());
        assert!(store.commit_checked(number, &id).is_err());
        // A file shorter than the part: given up, nothing left.
        let number = store.begin(other).unwrap().unwrap();
        assert!(store
            .append_from_file(number, &file, at, 0, size + 10)
            .is_err());
        let left: Vec<_> = fs::read_dir(store.root().join("doc/a/a"))
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(left, vec![format!("{id}.k")]);
        // A copy within the store: checked as it passes.
        let to = "doc/b/a/copy";
        assert_eq!(
            store.copy_checked(&key, to, &id).unwrap(),
            Some((Checked::Made { crc32 }, size))
        );
        assert_eq!(store.read(to).unwrap().as_deref(), Some(&asset[..]));
        assert_eq!(
            store.copy_checked(&key, to, &id).unwrap(),
            Some((Checked::Exists, size))
        );
        assert_eq!(
            store
                .copy_checked(&key, "doc/b/a/other", "sha256-0")
                .unwrap(),
            Some((Checked::Damaged, size))
        );
        assert_eq!(store.size("doc/b/a/other").unwrap(), None);
        assert_eq!(store.copy_checked("doc/a/a/none", to, &id).unwrap(), None);
        // Nor are the temporary files of the given-up writes.
        assert_eq!(
            fs::read_dir(store.root())
                .unwrap()
                .filter(|e| e
                    .as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .contains(TEMP_MARK))
                .count(),
            0
        );
        fs::remove_dir_all(store.root()).unwrap();
    }

    #[test]
    fn a_write_in_pieces_stopped_in_the_middle_is_removed_at_the_next_start() {
        let root = scratch("pieces-stopped");
        {
            let store = Store::open(root.clone()).unwrap();
            let number = store.begin("doc/a/a/sha256-1").unwrap().unwrap();
            store.append(number, b"half of it").unwrap();
            // The program stops here: no commit, no abort.
        }
        let store = Store::open_tidying(root, Duration::ZERO).unwrap();
        assert_eq!(store.size("doc/a/a/sha256-1").unwrap(), None);
        let left: Vec<_> = fs::read_dir(store.root().join("doc/a/a"))
            .map(|d| d.map(|e| e.unwrap().file_name()).collect())
            .unwrap_or_default();
        assert!(left.is_empty(), "{left:?}");
        fs::remove_dir_all(store.root()).unwrap();
    }

    #[test]
    fn a_value_written_whole_reads_in_pieces() {
        // The `.k` files of earlier versions are plain bytes: read as before.
        let store = Store::open(scratch("old-k")).unwrap();
        assert!(store.create("doc/a/a/sha256-1", b"0123456789").unwrap());
        assert_eq!(store.size("doc/a/a/sha256-1").unwrap(), Some(10));
        assert_eq!(
            store
                .read_range("doc/a/a/sha256-1", 3, 6)
                .unwrap()
                .as_deref(),
            Some(&b"345"[..])
        );
        fs::remove_dir_all(store.root()).unwrap();
    }

    #[test]
    fn temporaries_left_by_a_stopped_program_are_removed_and_never_listed() {
        let root = scratch("temps");
        fs::create_dir_all(root.join("doc/a")).unwrap();
        fs::write(root.join("doc/a/info.k"), b"kept").unwrap();
        fs::write(root.join("doc/a/info.k.tmp-1-0"), b"half").unwrap();
        let store = Store::at(root.clone());
        assert_eq!(store.list("doc/").unwrap(), vec!["doc/a/info"]);
        // A fresh one may be another program's write in progress: it stays.
        let store = Store::open(root.clone()).unwrap();
        assert!(root.join("doc/a/info.k.tmp-1-0").exists());
        let store2 = Store::open_tidying(root.clone(), Duration::ZERO).unwrap();
        assert!(!root.join("doc/a/info.k.tmp-1-0").exists());
        drop(store2);
        assert_eq!(
            store.read("doc/a/info").unwrap().as_deref(),
            Some(&b"kept"[..])
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn concurrent_creates_make_one_winner() {
        let store = std::sync::Arc::new(Store::open(scratch("race")).unwrap());
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let store = std::sync::Arc::clone(&store);
                std::thread::spawn(move || {
                    store
                        .create("doc/a/s/x", format!("{i}").as_bytes())
                        .unwrap()
                })
            })
            .collect();
        let wins = handles
            .into_iter()
            .map(|h| h.join().unwrap())
            .filter(|w| *w)
            .count();
        assert_eq!(wins, 1);
        fs::remove_dir_all(store.root()).unwrap();
    }

    /// The child of `a_write_stopped_by_a_kill_leaves_old_or_new`: replaces
    /// one key again and again with a file of one repeated byte, until killed.
    #[test]
    #[ignore]
    fn writer_until_killed() {
        let Ok(root) = std::env::var("GALATSA_STORE_KILL_ROOT") else {
            return;
        };
        let store = Store::at(PathBuf::from(root));
        let mut n: u8 = 0;
        loop {
            n = n.wrapping_add(1).max(1);
            store.write("doc/a/cp/0001", &vec![n; 4 << 20]).unwrap();
        }
    }

    /// A process killed in the middle of writes leaves the key's old bytes or
    /// new ones, never a mix or a short file (docs/adr/0006, section 3).
    #[test]
    fn a_write_stopped_by_a_kill_leaves_old_or_new() {
        let root = scratch("kill");
        let store = Store::open(root.clone()).unwrap();
        store.write("doc/a/cp/0001", &vec![0u8; 4 << 20]).unwrap();
        let exe = std::env::current_exe().unwrap();
        let mut written = 0;
        for round in 0..6 {
            let mut child = std::process::Command::new(&exe)
                .args([
                    "--ignored",
                    "--exact",
                    "store::tests::writer_until_killed",
                    "--nocapture",
                ])
                .env("GALATSA_STORE_KILL_ROOT", &root)
                .spawn()
                .unwrap();
            std::thread::sleep(std::time::Duration::from_millis(150 + round * 97));
            child.kill().unwrap();
            child.wait().unwrap();
            let bytes = store
                .read("doc/a/cp/0001")
                .unwrap()
                .expect("the key is there");
            assert_eq!(bytes.len(), 4 << 20, "round {round}: a whole file");
            assert!(
                bytes.iter().all(|b| *b == bytes[0]),
                "round {round}: one write's bytes"
            );
            if bytes[0] != 0 {
                written += 1;
            }
        }
        // The writer did write before it was killed (else this proves nothing).
        assert!(written > 0, "no round saw the writer's bytes");
        // A later start removes what the killed writer left half done.
        drop(Store::open_tidying(root.clone(), Duration::ZERO).unwrap());
        let left: Vec<_> = fs::read_dir(root.join("doc/a/cp")).unwrap().collect();
        assert_eq!(left.len(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_users_file_keeps_its_link_and_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("user");
        fs::create_dir_all(&dir).unwrap();
        let real = dir.join("real.galatsa");
        fs::write(&real, b"old").unwrap();
        fs::set_permissions(&real, fs::Permissions::from_mode(0o600)).unwrap();
        let link = dir.join("link.galatsa");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        replace_user_file(&link, b"new").unwrap();
        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(fs::read(&real).unwrap(), b"new");
        assert_eq!(
            fs::metadata(&real).unwrap().permissions().mode() & 0o777,
            0o600
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn replace_file_keeps_the_old_file_when_it_cannot_write() {
        let dir = scratch("replace");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Talk.galatsa");
        replace_file(&file, b"old").unwrap();
        replace_file(&file, b"new").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"new");
        // A folder in the way of the temporary name's folder: the write fails
        // and the file is untouched.
        let missing = dir.join("no-such-folder").join("x.galatsa");
        assert!(replace_file(&missing, b"x").is_err());
        assert_eq!(fs::read(&file).unwrap(), b"new");
        assert_eq!(
            fs::read_dir(&dir).unwrap().count(),
            1,
            "no temporary file left"
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
