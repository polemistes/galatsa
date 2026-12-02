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

use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

/// The suffix of a key's file.
const KEY_SUFFIX: &str = ".k";
/// The marker of a temporary file; what follows it makes the name unique.
const TEMP_MARK: &str = ".tmp-";

pub struct Store {
    root: PathBuf,
}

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
fn sync_dir(dir: &Path) -> io::Result<()> {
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
fn rename_over(from: &Path, to: &Path) -> io::Result<()> {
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
        let store = Store { root };
        store.remove_temporaries(&store.root.clone(), age)?;
        Ok(store)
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
        let linked = fs::hard_link(&temp, &path);
        let _ = fs::remove_file(&temp);
        let made = match linked {
            Ok(()) => true,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => false,
            // No hard links here (FAT, exFAT): create_new is atomic for the
            // check; the bytes are not.
            Err(_) => match write_new(&path, bytes) {
                Ok(()) => true,
                Err(e) if e.kind() == ErrorKind::AlreadyExists => false,
                Err(e) => {
                    let _ = fs::remove_file(&path);
                    return Err(format!("create {key}: {e}"));
                }
            },
        };
        if made {
            sync_dir(&dir).map_err(|e| format!("create {key}: {e}"))?;
        }
        Ok(made)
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
    fn temporaries_left_by_a_stopped_program_are_removed_and_never_listed() {
        let root = scratch("temps");
        fs::create_dir_all(root.join("doc/a")).unwrap();
        fs::write(root.join("doc/a/info.k"), b"kept").unwrap();
        fs::write(root.join("doc/a/info.k.tmp-1-0"), b"half").unwrap();
        let store = Store { root: root.clone() };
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
        let store = Store {
            root: PathBuf::from(root),
        };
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
