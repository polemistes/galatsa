// SPDX-License-Identifier: GPL-3.0-or-later

//! The folder of media files beside a presentation file (docs/adr/0069;
//! the format's side is docs/adr/0001, section 8.4). The page names a folder
//! by a number this module gives, never by a path: a folder is known only
//! when the user picked it in the folder dialog, or when it is beside a file
//! the user chose, under a name the format allows (`check_folder_name`).
//! The names of the files in it come from the page as an asset's id and an
//! extension (`check_media_name`), never as a path; a symbolic link in the
//! folder is not followed.
//!
//! What keeps the users' work:
//!
//! - A media file is written under a temporary name, flushed, read back from
//!   the disk and checked against its id, and only then given its name, and
//!   only if the name is free (a hard link, which fails where the name is
//!   taken). Nothing in the folder is ever written over or removed, but for
//!   the program's own temporary files (`tidy`).
//! - A file that is not what its name says is only given another name
//!   (`set_aside`).

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::Serialize;

use crate::store::{copy_range, sync_dir, Hashes};

/// The mark in the name of the program's temporary files in the folder
/// (packages/storage, `media-folder.ts`, makes the same).
const TEMPORARY: &str = ".galatsa-tmp-";

/// The most bytes of a folder's name, as the format allows (ext4's NAME_MAX;
/// packages/format, `media-folder.ts`).
const NAME_BYTES: usize = 255;

/// How many bytes one call reads when it reads a file through (1 MiB).
const READ_BUFFER: usize = 1024 * 1024;

/// A folder's name as the format allows it (docs/adr/0001, section 8.4):
/// a name that is a valid file name on Windows, macOS and Linux.
pub fn check_folder_name(name: &str) -> Result<(), String> {
    const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];
    let bad = || Err(format!("not a media folder's name: {name:?}"));
    if name.is_empty() || name.len() > NAME_BYTES || name == "." || name == ".." {
        return bad();
    }
    if name
        .chars()
        .any(|c| (c as u32) < 32 || "<>:\"/\\|?*".contains(c) || c == '\u{7f}')
    {
        return bad();
    }
    if name.ends_with(' ') || name.ends_with('.') {
        return bad();
    }
    let stem = name.split('.').next().unwrap_or("").trim_end();
    let upper = stem.to_uppercase();
    let numbered = |prefix: &str| {
        upper.strip_prefix(prefix).is_some_and(|rest| {
            matches!(rest, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
                || matches!(rest, "\u{b9}" | "\u{b2}" | "\u{b3}")
        })
    };
    if RESERVED.contains(&upper.as_str()) || numbered("COM") || numbered("LPT") {
        return bad();
    }
    Ok(())
}

/// A media file's name: `sha256-<64 hex>.<1 to 10 of a-z0-9>`.
pub fn check_media_name(name: &str) -> Result<(), String> {
    let ok = name.split_once('.').is_some_and(|(id, ext)| {
        id.strip_prefix("sha256-").is_some_and(|hex| {
            hex.len() == 64
                && hex
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        }) && (1..=10).contains(&ext.len())
            && ext
                .bytes()
                .all(|b| b.is_ascii_digit() || b.is_ascii_lowercase())
    });
    if ok {
        Ok(())
    } else {
        Err(format!("not a media file's name: {name:?}"))
    }
}

/// The asset id a media file's name gives.
fn id_of(name: &str) -> &str {
    name.split_once('.').map(|(id, _)| id).unwrap_or(name)
}

/// True for a name of the program's temporary files.
fn is_temporary(name: &str) -> bool {
    name.starts_with('.') && name.contains(TEMPORARY)
}

/// A folder as the page sees it.
#[derive(Serialize, Debug)]
pub struct FolderInfo {
    /// The number the page names it by.
    pub folder: u64,
    /// Its name.
    pub name: String,
    /// Where it is, for messages.
    #[serde(rename = "where")]
    pub place: String,
    /// False where the system says it cannot be written.
    pub writable: bool,
}

/// What a read through gave: the id, CRC-32 and size.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Digest {
    pub id: String,
    pub crc32: u32,
    pub size: u64,
}

/// A write to a folder in progress.
struct Adding {
    dir: PathBuf,
    name: String,
    temp: PathBuf,
    file: File,
    written: u64,
}

/// A read through in progress (`digest`), so that it can show progress and
/// be stopped between calls.
struct Reading {
    file: File,
    hashes: Hashes,
}

/// The folders the page may use, and the writes and reads in progress.
pub struct MediaFolders {
    next: AtomicU64,
    folders: Mutex<HashMap<u64, PathBuf>>,
    adding: Mutex<HashMap<u64, Adding>>,
    reading: Mutex<HashMap<u64, Reading>>,
}

/// What `add_commit` did.
#[derive(Debug, PartialEq, Eq)]
pub enum Added {
    /// Written, read back, checked and named.
    Named,
    /// The name was taken: the write was given up. The file there may be anything.
    Exists,
    /// What was read back is not what the id names: nothing named.
    Damaged,
}

impl Default for MediaFolders {
    fn default() -> Self {
        MediaFolders::new()
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl MediaFolders {
    pub fn new() -> MediaFolders {
        MediaFolders {
            next: AtomicU64::new(1),
            folders: Mutex::new(HashMap::new()),
            adding: Mutex::new(HashMap::new()),
            reading: Mutex::new(HashMap::new()),
        }
    }

    fn number(&self) -> u64 {
        self.next.fetch_add(1, Ordering::Relaxed)
    }

    /// Lets the page use `dir`, which the user picked or which is beside a
    /// file the user chose; the same number for the same folder.
    pub fn grant(&self, dir: &Path) -> io::Result<FolderInfo> {
        let meta = fs::metadata(dir)?;
        if !meta.is_dir() {
            return Err(io::Error::new(ErrorKind::NotADirectory, "not a folder"));
        }
        let mut folders = lock(&self.folders);
        let folder = match folders.iter().find(|(_, p)| p.as_path() == dir) {
            Some((n, _)) => *n,
            None => {
                let n = self.number();
                folders.insert(n, dir.to_path_buf());
                n
            }
        };
        Ok(FolderInfo {
            folder,
            name: dir
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            place: dir.to_string_lossy().into_owned(),
            writable: !meta.permissions().readonly(),
        })
    }

    /// The folder named `name` beside `file` (a file the user chose), made
    /// first if `create`; None if it is not there (and not made).
    pub fn beside(
        &self,
        file: &Path,
        name: &str,
        create: bool,
    ) -> Result<Option<FolderInfo>, String> {
        check_folder_name(name)?;
        let parent = file
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .ok_or("the file has no folder")?;
        let dir = parent.join(name);
        match fs::metadata(&dir) {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return Ok(None),
            Err(e) if e.kind() == ErrorKind::NotFound && create => match fs::create_dir(&dir) {
                Ok(()) => {
                    let _ = sync_dir(parent);
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(format!("{}: {e}", dir.display())),
            },
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("{}: {e}", dir.display())),
        }
        self.grant(&dir)
            .map(Some)
            .map_err(|e| format!("{}: {e}", dir.display()))
    }

    fn dir(&self, folder: u64) -> Result<PathBuf, String> {
        lock(&self.folders)
            .get(&folder)
            .cloned()
            .ok_or_else(|| format!("no folder {folder}"))
    }

    /// A media file in a folder: its path, if it is a plain file (not a
    /// link); None if it is not there.
    pub fn file(&self, folder: u64, name: &str) -> Result<Option<PathBuf>, String> {
        check_media_name(name)?;
        let path = self.dir(folder)?.join(name);
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.file_type().is_file() => Ok(Some(path)),
            Ok(_) => Ok(None),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("{name}: {e}")),
        }
    }

    /// The media files in a folder and their sizes; other names, links and
    /// folders are left out. An error if the folder cannot be read.
    pub fn list(&self, folder: u64) -> Result<Vec<(String, u64)>, String> {
        let dir = self.dir(folder)?;
        let mut out = Vec::new();
        for entry in fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))? {
            let Ok(entry) = entry else { continue };
            let Some(name) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            if check_media_name(&name).is_err() {
                continue;
            }
            match entry.metadata() {
                Ok(meta) if meta.file_type().is_file() => out.push((name, meta.len())),
                _ => {}
            }
        }
        out.sort();
        Ok(out)
    }

    /// A part of a media file (`start` up to `end`, at most 64 MiB).
    pub fn read_range(
        &self,
        folder: u64,
        name: &str,
        start: u64,
        end: u64,
    ) -> Result<Vec<u8>, String> {
        let path = self.file(folder, name)?.ok_or("absent")?;
        crate::userfile::read_range(&path, start, end, crate::userfile::CHECK_BUDGET)
            .map_err(|e| format!("{name}: {e}"))
    }

    /// Begins reading a media file through: its number and size, or None
    /// if it is not there.
    pub fn digest_begin(&self, folder: u64, name: &str) -> Result<Option<(u64, u64)>, String> {
        let Some(path) = self.file(folder, name)? else {
            return Ok(None);
        };
        let file = File::open(&path).map_err(|e| format!("{name}: {e}"))?;
        let size = file.metadata().map_err(|e| format!("{name}: {e}"))?.len();
        let n = self.number();
        lock(&self.reading).insert(
            n,
            Reading {
                file,
                hashes: Hashes::new(),
            },
        );
        Ok(Some((n, size)))
    }

    /// Reads up to `bytes` more of a read through: how many it read (0 at
    /// the end).
    pub fn digest_step(&self, reading: u64, bytes: u64) -> Result<u64, String> {
        let mut map = lock(&self.reading);
        let r = map.get_mut(&reading).ok_or("no such read")?;
        let mut buffer = vec![0u8; READ_BUFFER];
        let mut done = 0u64;
        while done < bytes {
            let want = (bytes - done).min(READ_BUFFER as u64) as usize;
            let got = match r.file.read(&mut buffer[..want]) {
                Ok(got) => got,
                Err(e) => {
                    map.remove(&reading);
                    return Err(e.to_string());
                }
            };
            if got == 0 {
                break;
            }
            r.hashes.update(&buffer[..got]);
            done += got as u64;
        }
        Ok(done)
    }

    /// Ends a read through: the id, CRC-32 and size of what was read.
    pub fn digest_finish(&self, reading: u64) -> Result<Digest, String> {
        let r = lock(&self.reading).remove(&reading).ok_or("no such read")?;
        let size = r.hashes_length();
        let (id, crc32) = r.hashes.finish();
        Ok(Digest { id, crc32, size })
    }

    /// Gives up a read through.
    pub fn digest_abort(&self, reading: u64) {
        lock(&self.reading).remove(&reading);
    }

    /// Begins writing a media file under a temporary name; None (nothing
    /// written) if the name is taken.
    pub fn add_begin(&self, folder: u64, name: &str) -> Result<Option<u64>, String> {
        check_media_name(name)?;
        let dir = self.dir(folder)?;
        let path = dir.join(name);
        if fs::symlink_metadata(&path).is_ok() {
            return Ok(None);
        }
        let temp = dir.join(temporary_name(name));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| format!("{name}: {e}"))?;
        let n = self.number();
        lock(&self.adding).insert(
            n,
            Adding {
                dir,
                name: name.to_string(),
                temp,
                file,
                written: 0,
            },
        );
        Ok(Some(n))
    }

    /// Runs `write` on a write in progress; on failure the write is given
    /// up (its temporary file removed). The write is taken out meanwhile,
    /// so that others need not wait.
    fn with_adding(
        &self,
        adding: u64,
        write: impl FnOnce(&mut Adding) -> io::Result<()>,
    ) -> Result<(), String> {
        let mut a = lock(&self.adding).remove(&adding).ok_or("no such write")?;
        match write(&mut a) {
            Ok(()) => {
                lock(&self.adding).insert(adding, a);
                Ok(())
            }
            Err(e) => {
                let message = format!("{}: {e}", a.name);
                drop(a.file);
                let _ = fs::remove_file(&a.temp);
                Err(message)
            }
        }
    }

    /// Adds bytes the page has to a write in progress.
    pub fn add_bytes(&self, adding: u64, bytes: &[u8]) -> Result<(), String> {
        self.with_adding(adding, |a| {
            a.file.write_all(bytes)?;
            a.written += bytes.len() as u64;
            Ok(())
        })
    }

    /// Adds the bytes from `start` up to `end` of a file (the store's copy,
    /// or a media file in another folder) to a write in progress; the parts
    /// follow each other from the first byte.
    pub fn add_from_file(
        &self,
        adding: u64,
        from: &Path,
        start: u64,
        end: u64,
    ) -> Result<(), String> {
        self.with_adding(adding, |a| {
            if a.written != start || end < start {
                return Err(io::Error::other(format!(
                    "a part from {start}, after {} bytes",
                    a.written
                )));
            }
            let mut source = File::open(from)?;
            copy_range(&mut source, start, end, &mut a.file, |_| {})?;
            a.written = end;
            Ok(())
        })
    }

    /// Ends a write: flushes it, reads it back from the disk and checks it
    /// against `id`, and names it if the name is free. The temporary file is
    /// gone afterwards, whatever happened.
    pub fn add_commit(&self, adding: u64, id: &str) -> Result<Added, String> {
        let a = lock(&self.adding).remove(&adding).ok_or("no such write")?;
        let Adding {
            dir,
            name,
            temp,
            file,
            ..
        } = a;
        let result = (|| -> io::Result<Added> {
            file.sync_all()?;
            drop(file);
            if hash_file(&temp)?.id != id || id_of(&name) != id {
                return Ok(Added::Damaged);
            }
            let path = dir.join(&name);
            let made = match fs::hard_link(&temp, &path) {
                Ok(()) => true,
                Err(e) if e.kind() == ErrorKind::AlreadyExists => false,
                // A file system without hard links (FAT, exFAT): renamed if
                // the name is free. Between the look and the rename another
                // program could make the name; see docs/adr/0069.
                Err(_) => {
                    if fs::symlink_metadata(&path).is_ok() {
                        false
                    } else {
                        fs::rename(&temp, &path)?;
                        true
                    }
                }
            };
            sync_dir(&dir)?;
            Ok(if made { Added::Named } else { Added::Exists })
        })();
        let _ = fs::remove_file(&temp);
        result.map_err(|e| format!("{name}: {e}"))
    }

    /// Gives up a write; nothing of it stays.
    pub fn add_abort(&self, adding: u64) {
        if let Some(a) = lock(&self.adding).remove(&adding) {
            drop(a.file);
            let _ = fs::remove_file(&a.temp);
        }
    }

    /// Gives a media file that is not what its name says the first free
    /// name of `<name>.damaged`, `<name>.damaged-2`, …; never removes it.
    pub fn set_aside(&self, folder: u64, name: &str) -> Result<(), String> {
        let Some(path) = self.file(folder, name)? else {
            return Ok(());
        };
        let dir = self.dir(folder)?;
        for n in 1u32.. {
            let other = if n == 1 {
                format!("{name}.damaged")
            } else {
                format!("{name}.damaged-{n}")
            };
            let target = dir.join(&other);
            match fs::hard_link(&path, &target) {
                Ok(()) => {
                    fs::remove_file(&path).map_err(|e| format!("{name}: {e}"))?;
                    let _ = sync_dir(&dir);
                    return Ok(());
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                Err(_) => {
                    if fs::symlink_metadata(&target).is_ok() {
                        continue;
                    }
                    fs::rename(&path, &target).map_err(|e| format!("{name}: {e}"))?;
                    let _ = sync_dir(&dir);
                    return Ok(());
                }
            }
        }
        Ok(())
    }

    /// Removes the program's own temporary files in a folder (writes that
    /// were stopped); nothing else.
    pub fn tidy(&self, folder: u64) -> Result<(), String> {
        let dir = self.dir(folder)?;
        let entries = fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let busy: Vec<PathBuf> = lock(&self.adding)
            .values()
            .map(|a| a.temp.clone())
            .collect();
        for entry in entries.flatten() {
            let Some(name) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            let plain = entry.file_type().is_ok_and(|t| t.is_file());
            if plain && is_temporary(&name) && !busy.contains(&entry.path()) {
                let _ = fs::remove_file(entry.path());
            }
        }
        Ok(())
    }
}

impl Reading {
    fn hashes_length(&self) -> u64 {
        self.hashes.length()
    }
}

/// A temporary name for a media file being written, unique among the
/// program's writes and processes.
fn temporary_name(final_name: &str) -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!(".{final_name}{TEMPORARY}{:x}-{n:x}", std::process::id())
}

/// A file's id, CRC-32 and size, read through from the disk.
fn hash_file(path: &Path) -> io::Result<Digest> {
    let mut file = File::open(path)?;
    let mut hashes = Hashes::new();
    let mut buffer = vec![0u8; READ_BUFFER];
    loop {
        let got = file.read(&mut buffer)?;
        if got == 0 {
            break;
        }
        hashes.update(&buffer[..got]);
    }
    let size = hashes.length();
    let (id, crc32) = hashes.finish();
    Ok(Digest { id, crc32, size })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "galatsa-media-folder-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn id_of_bytes(bytes: &[u8]) -> String {
        let mut h = Hashes::new();
        h.update(bytes);
        h.finish().0
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        out.sort();
        out
    }

    #[test]
    fn folder_names_follow_the_format() {
        for ok in ["Talk media", "Galatsa media", "æøå media", "a.b"] {
            assert!(check_folder_name(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            ".",
            "..",
            "a/b",
            "a\\b",
            "a:b",
            "a*",
            "end.",
            "end ",
            "CON",
            "con.txt",
            "LPT1",
            "COM\u{b9}",
            "tab\there",
        ] {
            assert!(check_folder_name(bad).is_err(), "{bad:?}");
        }
        assert!(check_folder_name(&"x".repeat(256)).is_err());
    }

    #[test]
    fn media_names_are_an_id_and_an_extension() {
        let id = id_of_bytes(b"x");
        assert!(check_media_name(&format!("{id}.mp4")).is_ok());
        for bad in [
            id.clone(),
            format!("{id}.MP4"),
            format!("{id}.mp4.damaged"),
            format!("../{id}.mp4"),
            format!("{id}.12345678901"),
            "sha256-abc.mp4".to_string(),
        ] {
            assert!(check_media_name(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_folder_beside_a_file_is_made_only_when_asked() {
        let dir = scratch("beside");
        let file = dir.join("Talk.galatsa");
        fs::write(&file, b"zip").unwrap();
        let folders = MediaFolders::new();
        assert!(folders
            .beside(&file, "Talk media", false)
            .unwrap()
            .is_none());
        assert!(!dir.join("Talk media").exists());
        let made = folders.beside(&file, "Talk media", true).unwrap().unwrap();
        assert_eq!(made.name, "Talk media");
        assert!(made.writable);
        let again = folders.beside(&file, "Talk media", false).unwrap().unwrap();
        assert_eq!(again.folder, made.folder);
        assert!(folders.beside(&file, "../elsewhere", true).is_err());
        assert!(folders.beside(&file, "a/b", true).is_err());
        assert!(folders.list(made.folder).unwrap().is_empty());
        assert!(folders.list(made.folder + 1000).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_media_file_is_written_checked_and_named_only_if_free() {
        let dir = scratch("add");
        let folders = MediaFolders::new();
        let folder = folders.grant(&dir).unwrap().folder;
        let bytes = vec![7u8; 3 * READ_BUFFER + 5];
        let id = id_of_bytes(&bytes);
        let name = format!("{id}.webm");
        let source = dir.join("source.bin");
        fs::write(&source, &bytes).unwrap();
        let w = folders.add_begin(folder, &name).unwrap().unwrap();
        folders.add_from_file(w, &source, 0, 1000).unwrap();
        assert!(
            folders.add_from_file(w, &source, 5, 10).is_err(),
            "out of order"
        );
        // The failed part gave the write up.
        assert!(folders.add_commit(w, &id).is_err());
        let w = folders.add_begin(folder, &name).unwrap().unwrap();
        folders.add_from_file(w, &source, 0, 1000).unwrap();
        folders
            .add_from_file(w, &source, 1000, bytes.len() as u64)
            .unwrap();
        assert_eq!(folders.add_commit(w, &id).unwrap(), Added::Named);
        assert_eq!(fs::read(dir.join(&name)).unwrap(), bytes);
        assert_eq!(
            folders.list(folder).unwrap(),
            vec![(name.clone(), bytes.len() as u64)]
        );
        // Taken: nothing is written.
        assert!(folders.add_begin(folder, &name).unwrap().is_none());
        assert_eq!(names(&dir), vec![name.clone(), "source.bin".to_string()]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_write_of_other_bytes_names_nothing() {
        let dir = scratch("damaged");
        let folders = MediaFolders::new();
        let folder = folders.grant(&dir).unwrap().folder;
        let id = id_of_bytes(b"right");
        let name = format!("{id}.mp3");
        let w = folders.add_begin(folder, &name).unwrap().unwrap();
        folders.add_bytes(w, b"wrong").unwrap();
        assert_eq!(folders.add_commit(w, &id).unwrap(), Added::Damaged);
        assert!(names(&dir).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_made_meanwhile_is_not_written_over() {
        let dir = scratch("race");
        let folders = MediaFolders::new();
        let folder = folders.grant(&dir).unwrap().folder;
        let id = id_of_bytes(b"mine");
        let name = format!("{id}.mp3");
        let w = folders.add_begin(folder, &name).unwrap().unwrap();
        folders.add_bytes(w, b"mine").unwrap();
        fs::write(dir.join(&name), b"theirs").unwrap();
        assert_eq!(folders.add_commit(w, &id).unwrap(), Added::Exists);
        assert_eq!(fs::read(dir.join(&name)).unwrap(), b"theirs");
        assert_eq!(names(&dir), vec![name]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn set_aside_renames_and_never_removes() {
        let dir = scratch("aside");
        let folders = MediaFolders::new();
        let folder = folders.grant(&dir).unwrap().folder;
        let id = id_of_bytes(b"x");
        let name = format!("{id}.mp4");
        fs::write(dir.join(&name), b"first").unwrap();
        folders.set_aside(folder, &name).unwrap();
        fs::write(dir.join(&name), b"second").unwrap();
        folders.set_aside(folder, &name).unwrap();
        assert_eq!(
            names(&dir),
            vec![format!("{name}.damaged"), format!("{name}.damaged-2")]
        );
        assert_eq!(
            fs::read(dir.join(format!("{name}.damaged"))).unwrap(),
            b"first"
        );
        // Not a media file's name: refused.
        assert!(folders.set_aside(folder, "notes.txt").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn tidy_removes_only_the_programs_temporary_files() {
        let dir = scratch("tidy");
        let folders = MediaFolders::new();
        let folder = folders.grant(&dir).unwrap().folder;
        let id = id_of_bytes(b"x");
        let name = format!("{id}.mp4");
        fs::write(dir.join(temporary_name(&name)), b"stopped").unwrap();
        fs::write(dir.join("notes.txt"), b"user's").unwrap();
        fs::write(dir.join(".hidden"), b"user's").unwrap();
        fs::write(dir.join(&name), b"x").unwrap();
        let busy = folders
            .add_begin(folder, &format!("{}.mp3", id))
            .unwrap()
            .unwrap();
        folders.tidy(folder).unwrap();
        let left = names(&dir);
        assert!(left.contains(&"notes.txt".to_string()));
        assert!(left.contains(&".hidden".to_string()));
        assert!(left.contains(&name));
        // The write in progress keeps its temporary file; the stopped one is gone.
        assert_eq!(left.iter().filter(|n| is_temporary(n)).count(), 1);
        folders.add_abort(busy);
        assert_eq!(left.len() - 1, names(&dir).len());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn listing_and_reading_leave_links_out() {
        let dir = scratch("links");
        let folders = MediaFolders::new();
        let folder = folders.grant(&dir).unwrap().folder;
        let id = id_of_bytes(b"x");
        let name = format!("{id}.mp4");
        fs::write(dir.join("outside"), b"secret").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("outside"), dir.join(&name)).unwrap();
            assert!(folders.list(folder).unwrap().is_empty());
            assert!(folders.file(folder, &name).unwrap().is_none());
            assert!(folders.digest_begin(folder, &name).unwrap().is_none());
        }
        assert!(folders.file(folder, "../outside").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_read_through_gives_the_id() {
        let dir = scratch("digest");
        let folders = MediaFolders::new();
        let folder = folders.grant(&dir).unwrap().folder;
        let bytes = vec![3u8; 2 * READ_BUFFER + 1];
        let id = id_of_bytes(&bytes);
        let name = format!("{id}.ogg");
        fs::write(dir.join(&name), &bytes).unwrap();
        let (r, size) = folders.digest_begin(folder, &name).unwrap().unwrap();
        assert_eq!(size, bytes.len() as u64);
        let mut done = 0;
        loop {
            let got = folders.digest_step(r, READ_BUFFER as u64).unwrap();
            if got == 0 {
                break;
            }
            done += got;
        }
        assert_eq!(done, size);
        let digest = folders.digest_finish(r).unwrap();
        assert_eq!(digest.id, id);
        assert_eq!(digest.size, size);
        let _ = fs::remove_dir_all(&dir);
    }
}
