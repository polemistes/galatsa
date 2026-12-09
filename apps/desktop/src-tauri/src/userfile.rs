// SPDX-License-Identifier: GPL-3.0-or-later

//! A presentation saved to the user's file from a plan of parts
//! (docs/adr/0067-saving-and-opening-in-pieces.md): the bytes the storage
//! layer made come from the page, a few MiB at a time; each asset is copied
//! by the program from its file in the store, so no asset passes through the
//! page or is held whole in memory.
//!
//! The file is written next to the user's as a temporary file, which is
//! flushed and then read through and checked before it is renamed over the
//! user's file: the bytes from the page against the SHA-256 they had when
//! they came, each asset against the CRC-32 it had when it came into the
//! program. Until the rename, the user's file is as it was; a save that
//! fails, is stopped or finds a fault leaves it so, and the temporary file
//! is removed.
//!
//! A save is a number and a few calls (`begin`, `bytes`, `asset`, `check`,
//! `finish`, `abort`), each with a bounded amount of work, so the page can
//! show progress and stop between them. One save's calls come one after
//! another.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions, Permissions};
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use sha2::{Digest, Sha256};

use crate::store::{copy_range, rename_over, sync_dir, temp_path, Store};

/// The largest file FAT32 takes: 4 GiB less one byte (Microsoft, "File
/// system functionality comparison", docs/adr/0067).
pub const FAT32_MAX_FILE: u64 = 0xffff_ffff;

/// The start of the error a call gives when the file system does not take a
/// file this large.
pub const FILE_SYSTEM_LIMIT: &str = "file-system-limit";
/// The start of the error when an asset's copy in the store is not what its
/// CRC-32 says (it changed after it was checked); the asset's id follows.
pub const ASSET_CHANGED: &str = "asset-changed";
/// The start of the error when the written file reads back differently.
pub const WRITE_CHECK: &str = "write-check";

/// The saves in progress, by their number.
pub struct Saves {
    open: Mutex<HashMap<u64, Save>>,
}

static NEXT_SAVE: AtomicU64 = AtomicU64::new(1);

struct Save {
    /// The user's file (a symbolic link followed).
    real: PathBuf,
    temp: PathBuf,
    file: File,
    permissions: Option<Permissions>,
    /// Bytes written so far.
    written: u64,
    /// What was written, in order, for the check.
    parts: Vec<Written>,
    /// The asset being copied, if one is part way.
    asset: Option<AssetCopy>,
    /// The check, once it has begun; nothing is written after that.
    check: Option<Check>,
}

enum Written {
    Bytes { length: u64, sha: Vec<u8> },
    Asset { length: u64, crc32: u32, id: String },
}

struct AssetCopy {
    id: String,
    key: String,
    size: u64,
    crc32: u32,
    copied: u64,
    crc: crc32fast::Hasher,
}

struct Check {
    file: File,
    part: usize,
    in_part: u64,
    done: u64,
    sha: Sha256,
    crc: crc32fast::Hasher,
}

/// A writer that counts where it is, and calls a failed write that would
/// take the file past 4 GiB less one byte the file system's limit (FAT32
/// says "disk full" on some systems). On Linux and macOS a file system's
/// own limit is an error "file too large" (EFBIG), wherever it is.
struct Counted<'a, W: Write> {
    inner: &'a mut W,
    at: &'a mut u64,
}

impl<W: Write> Write for Counted<'_, W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        match self.inner.write(bytes) {
            Ok(n) => {
                *self.at += n as u64;
                Ok(n)
            }
            Err(e) if e.kind() == ErrorKind::Interrupted => Err(e),
            Err(e)
                if *self.at <= FAT32_MAX_FILE && *self.at + bytes.len() as u64 > FAT32_MAX_FILE =>
            {
                Err(io::Error::new(ErrorKind::FileTooLarge, e))
            }
            Err(e) => Err(e),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

fn write_error(e: io::Error) -> String {
    if e.kind() == ErrorKind::FileTooLarge {
        format!("{FILE_SYSTEM_LIMIT}: {e}")
    } else {
        e.to_string()
    }
}

/// How many bytes one call of `check` reads at most (64 MiB): the page
/// shows progress and can stop between calls, as with the store's pieces.
pub const CHECK_BUDGET: u64 = 64 * 1024 * 1024;

impl Saves {
    pub fn new() -> Saves {
        Saves {
            open: Mutex::new(HashMap::new()),
        }
    }

    /// Begins a save to the user's file at `path`: its number.
    pub fn begin(&self, path: &Path) -> Result<u64, String> {
        let real = match fs::symlink_metadata(path) {
            Ok(meta) if meta.file_type().is_symlink() => {
                fs::canonicalize(path).map_err(|e| e.to_string())?
            }
            _ => path.to_path_buf(),
        };
        let permissions = fs::metadata(&real).ok().map(|m| m.permissions());
        let temp = temp_path(&real);
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| e.to_string())?;
        let number = NEXT_SAVE.fetch_add(1, Ordering::Relaxed);
        self.open.lock().map_err(|e| e.to_string())?.insert(
            number,
            Save {
                real,
                temp,
                file,
                permissions,
                written: 0,
                parts: Vec::new(),
                asset: None,
                check: None,
            },
        );
        Ok(number)
    }

    /// Runs `work` on the save. On an error the save is given up: its
    /// temporary file is removed, and the user's file is as it was.
    fn with<T>(
        &self,
        number: u64,
        work: impl FnOnce(&mut Save) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut save = self
            .open
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&number)
            .ok_or_else(|| format!("no save {number}"))?;
        match work(&mut save) {
            Ok(value) => {
                self.open
                    .lock()
                    .map_err(|e| e.to_string())?
                    .insert(number, save);
                Ok(value)
            }
            Err(message) => {
                give_up(save);
                Err(message)
            }
        }
    }

    /// Adds bytes the page made.
    pub fn bytes(&self, number: u64, bytes: &[u8]) -> Result<(), String> {
        self.with(number, |save| {
            if save.asset.is_some() || save.check.is_some() {
                return Err("bytes in the middle of an asset, or after the check".into());
            }
            let mut to = Counted {
                inner: &mut save.file,
                at: &mut save.written,
            };
            to.write_all(bytes).map_err(write_error)?;
            save.parts.push(Written::Bytes {
                length: bytes.len() as u64,
                sha: Sha256::digest(bytes).to_vec(),
            });
            Ok(())
        })
    }

    /// Adds an asset's bytes from `start` up to `end`, copied from its file
    /// in the store (`key`), whose size and CRC-32 the plan gives. The parts
    /// of an asset follow each other from its first byte. When the last
    /// part is in, an error starting `asset-changed` if the store's copy is
    /// not of that size and CRC-32.
    #[allow(clippy::too_many_arguments)]
    pub fn asset(
        &self,
        number: u64,
        store: &Store,
        key: &str,
        id: &str,
        size: u64,
        crc32: u32,
        start: u64,
        end: u64,
    ) -> Result<(), String> {
        self.with(number, |save| {
            if save.check.is_some() || end < start || end > size {
                return Err("an asset's part out of order".into());
            }
            let changed = || format!("{ASSET_CHANGED}: {id}");
            let copy = save.asset.get_or_insert_with(|| AssetCopy {
                id: id.to_string(),
                key: key.to_string(),
                size,
                crc32,
                copied: 0,
                crc: crc32fast::Hasher::new(),
            });
            if copy.key != key || copy.id != id || copy.copied != start {
                return Err("an asset's part out of order".into());
            }
            let mut from = store.open_key(key)?.ok_or_else(changed)?;
            let length = from.metadata().map_err(|e| e.to_string())?.len();
            if length != size {
                return Err(changed());
            }
            let crc = &mut copy.crc;
            let mut to = Counted {
                inner: &mut save.file,
                at: &mut save.written,
            };
            copy_range(&mut from, start, end, &mut to, |bytes| crc.update(bytes)).map_err(|e| {
                match e.kind() {
                    ErrorKind::FileTooLarge => write_error(e),
                    ErrorKind::UnexpectedEof => changed(),
                    _ => e.to_string(),
                }
            })?;
            copy.copied = end;
            if end == size {
                let copy = save.asset.take().expect("the asset being copied");
                if copy.crc.finalize() != copy.crc32 {
                    return Err(changed());
                }
                save.parts.push(Written::Asset {
                    length: copy.size,
                    crc32: copy.crc32,
                    id: copy.id,
                });
            }
            Ok(())
        })
    }

    /// Checks a part of what was written, reading at most `budget` bytes:
    /// how many bytes are checked, and of how many. The first call flushes
    /// the file to the disk. An error starting `write-check` if the file
    /// reads back differently, `asset-changed` if an asset does.
    pub fn check(&self, number: u64, budget: u64) -> Result<(u64, u64), String> {
        self.with(number, |save| {
            if save.asset.is_some() {
                return Err("an asset is not whole".into());
            }
            if save.check.is_none() {
                save.file.sync_all().map_err(write_error)?;
                let file = File::open(&save.temp).map_err(|e| e.to_string())?;
                let length = file.metadata().map_err(|e| e.to_string())?.len();
                if length != save.written {
                    return Err(format!(
                        "{WRITE_CHECK}: the file is {length} bytes, not {}",
                        save.written
                    ));
                }
                save.check = Some(Check {
                    file,
                    part: 0,
                    in_part: 0,
                    done: 0,
                    sha: Sha256::new(),
                    crc: crc32fast::Hasher::new(),
                });
            }
            let check = save.check.as_mut().expect("the check");
            let mut left = budget.max(1);
            let mut buffer = vec![0u8; 1024 * 1024];
            while left > 0 && check.part < save.parts.len() {
                let part = &save.parts[check.part];
                let length = match part {
                    Written::Bytes { length, .. } | Written::Asset { length, .. } => *length,
                };
                let want = (length - check.in_part).min(left).min(buffer.len() as u64) as usize;
                if want > 0 {
                    check
                        .file
                        .read_exact(&mut buffer[..want])
                        .map_err(|e| format!("{WRITE_CHECK}: {e}"))?;
                    match part {
                        Written::Bytes { .. } => check.sha.update(&buffer[..want]),
                        Written::Asset { .. } => check.crc.update(&buffer[..want]),
                    }
                    check.in_part += want as u64;
                    check.done += want as u64;
                    left -= want as u64;
                }
                if check.in_part == length {
                    match part {
                        Written::Bytes { sha, .. } => {
                            let read = std::mem::take(&mut check.sha).finalize();
                            if read.as_slice() != sha.as_slice() {
                                return Err(format!(
                                    "{WRITE_CHECK}: the file differs before {}",
                                    check.done
                                ));
                            }
                        }
                        Written::Asset { crc32, id, .. } => {
                            let read = std::mem::take(&mut check.crc).finalize();
                            if read != *crc32 {
                                return Err(format!("{ASSET_CHANGED}: {id}"));
                            }
                        }
                    }
                    check.part += 1;
                    check.in_part = 0;
                }
            }
            Ok((check.done, save.written))
        })
    }

    /// Puts the checked file in place of the user's: its permissions kept,
    /// renamed over it, the folder flushed. An error, changing nothing, if
    /// the check has not read it all.
    pub fn finish(&self, number: u64) -> Result<(), String> {
        let save = self
            .open
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&number)
            .ok_or_else(|| format!("no save {number}"))?;
        let checked = save
            .check
            .as_ref()
            .is_some_and(|c| c.part == save.parts.len());
        if !checked {
            give_up(save);
            return Err("the file was not checked".into());
        }
        let Save {
            real,
            temp,
            file,
            permissions,
            check,
            ..
        } = save;
        drop(check);
        drop(file);
        let result = match &permissions {
            Some(p) => fs::set_permissions(&temp, p.clone()),
            None => Ok(()),
        }
        .and_then(|()| rename_over(&temp, &real));
        if let Err(e) = result {
            let _ = fs::remove_file(&temp);
            return Err(e.to_string());
        }
        if let Some(dir) = real.parent() {
            sync_dir(dir).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Gives up a save: its temporary file is removed; the user's file is
    /// as it was.
    pub fn abort(&self, number: u64) {
        let save = self.open.lock().ok().and_then(|mut o| o.remove(&number));
        if let Some(save) = save {
            give_up(save);
        }
    }
}

impl Default for Saves {
    fn default() -> Self {
        Saves::new()
    }
}

fn give_up(save: Save) {
    let Save {
        temp, file, check, ..
    } = save;
    drop(check);
    drop(file);
    let _ = fs::remove_file(&temp);
}

/// The bytes from `start` up to `end` of a file of the user's, fewer if it
/// is shorter. At most `max` bytes.
pub fn read_range(path: &Path, start: u64, end: u64, max: u64) -> io::Result<Vec<u8>> {
    if end.saturating_sub(start) > max {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            format!("a range of more than {max} bytes"),
        ));
    }
    let mut file = File::open(path)?;
    let mut out = Vec::new();
    if end > start {
        use std::io::Seek;
        file.seek(io::SeekFrom::Start(start))?;
        file.take(end - start).read_to_end(&mut out)?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Hashes;

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("galatsa-userfile-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A store with one asset in it: the store, the asset's key, id, bytes
    /// and CRC-32.
    fn store_with_asset(dir: &Path, length: usize) -> (Store, String, String, Vec<u8>, u32) {
        let store = Store::open(dir.join("library")).unwrap();
        let asset: Vec<u8> = (0..length).map(|i| (i * 31 % 253) as u8).collect();
        let mut hashes = Hashes::new();
        hashes.update(&asset);
        let (id, crc32) = hashes.finish();
        let key = format!("doc/a/a/{id}");
        assert!(store.create(&key, &asset).unwrap());
        (store, key, id, asset, crc32)
    }

    fn temporaries(dir: &Path) -> usize {
        fs::read_dir(dir)
            .unwrap()
            .filter(|e| {
                e.as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .contains(".tmp-")
            })
            .count()
    }

    /// Saves bytes, the asset in parts of `piece` bytes, and bytes.
    #[allow(clippy::too_many_arguments)]
    fn save_all(
        saves: &Saves,
        number: u64,
        store: &Store,
        key: &str,
        id: &str,
        asset: &[u8],
        crc32: u32,
        piece: u64,
    ) -> Result<(), String> {
        saves.bytes(number, b"head")?;
        let size = asset.len() as u64;
        let mut at = 0;
        while at < size {
            let end = (at + piece).min(size);
            saves.asset(number, store, key, id, size, crc32, at, end)?;
            at = end;
        }
        saves.bytes(number, b"tail")?;
        Ok(())
    }

    #[test]
    fn a_file_is_written_from_its_parts_checked_and_put_in_place() {
        let dir = scratch("whole");
        let (store, key, id, asset, crc32) = store_with_asset(&dir, 3_000_000);
        let path = dir.join("Talk.galatsa");
        fs::write(&path, b"old").unwrap();
        let saves = Saves::new();
        let number = saves.begin(&path).unwrap();
        save_all(&saves, number, &store, &key, &id, &asset, crc32, 1_000_000).unwrap();
        // Not in place until checked and finished.
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert!(saves.finish(number).is_err(), "not checked");
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(temporaries(&dir), 0);
        let number = saves.begin(&path).unwrap();
        save_all(&saves, number, &store, &key, &id, &asset, crc32, 1_000_000).unwrap();
        let total = 8 + asset.len() as u64;
        let mut steps = Vec::new();
        loop {
            let (done, of) = saves.check(number, 1_200_000).unwrap();
            assert_eq!(of, total);
            steps.push(done);
            if done == of {
                break;
            }
        }
        assert!(steps.len() > 2, "{steps:?}");
        saves.finish(number).unwrap();
        let mut expected = b"head".to_vec();
        expected.extend_from_slice(&asset);
        expected.extend_from_slice(b"tail");
        assert_eq!(fs::read(&path).unwrap(), expected);
        assert_eq!(temporaries(&dir), 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_changed_copy_in_the_store_is_found_and_the_old_file_kept() {
        let dir = scratch("changed");
        let (store, key, id, mut asset, crc32) = store_with_asset(&dir, 100_000);
        let path = dir.join("Talk.galatsa");
        fs::write(&path, b"old").unwrap();
        // The store's copy changed after it was checked (a disk's fault).
        asset[500] ^= 1;
        store.remove(std::slice::from_ref(&key)).unwrap();
        store.create(&key, &asset).unwrap();
        let saves = Saves::new();
        let number = saves.begin(&path).unwrap();
        let error = save_all(&saves, number, &store, &key, &id, &asset, crc32, 30_000).unwrap_err();
        assert_eq!(error, format!("{ASSET_CHANGED}: {id}"));
        // The save is given up: nothing more goes, nothing is left.
        assert!(saves.check(number, CHECK_BUDGET).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(temporaries(&dir), 0);
        // A copy that is gone, or of another size, is changed too.
        let number = saves.begin(&path).unwrap();
        let error = saves
            .asset(number, &store, "doc/a/a/none", &id, 10, crc32, 0, 10)
            .unwrap_err();
        assert!(error.starts_with(ASSET_CHANGED), "{error}");
        let number = saves.begin(&path).unwrap();
        let error = saves
            .asset(number, &store, &key, &id, 10, crc32, 0, 10)
            .unwrap_err();
        assert!(error.starts_with(ASSET_CHANGED), "{error}");
        assert_eq!(temporaries(&dir), 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_file_that_reads_back_differently_is_not_put_in_place() {
        let dir = scratch("check");
        let (store, key, id, asset, crc32) = store_with_asset(&dir, 200_000);
        let path = dir.join("Talk.galatsa");
        fs::write(&path, b"old").unwrap();
        let saves = Saves::new();
        // A byte the page made, changed on the disk after it was written.
        let number = saves.begin(&path).unwrap();
        save_all(&saves, number, &store, &key, &id, &asset, crc32, 50_000).unwrap();
        let temp = saves.open.lock().unwrap()[&number].temp.clone();
        let mut bytes = fs::read(&temp).unwrap();
        bytes[1] ^= 1;
        fs::write(&temp, &bytes).unwrap();
        let error = saves.check(number, CHECK_BUDGET).unwrap_err();
        assert!(error.starts_with(WRITE_CHECK), "{error}");
        // A byte of the asset.
        let number = saves.begin(&path).unwrap();
        save_all(&saves, number, &store, &key, &id, &asset, crc32, 50_000).unwrap();
        let temp = saves.open.lock().unwrap()[&number].temp.clone();
        let mut bytes = fs::read(&temp).unwrap();
        bytes[100] ^= 1;
        fs::write(&temp, &bytes).unwrap();
        assert_eq!(
            saves.check(number, CHECK_BUDGET).unwrap_err(),
            format!("{ASSET_CHANGED}: {id}")
        );
        // A file cut short.
        let number = saves.begin(&path).unwrap();
        save_all(&saves, number, &store, &key, &id, &asset, crc32, 50_000).unwrap();
        let temp = saves.open.lock().unwrap()[&number].temp.clone();
        let bytes = fs::read(&temp).unwrap();
        fs::write(&temp, &bytes[..bytes.len() - 1]).unwrap();
        let error = saves.check(number, CHECK_BUDGET).unwrap_err();
        assert!(error.starts_with(WRITE_CHECK), "{error}");
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(temporaries(&dir), 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_save_given_up_at_any_call_leaves_the_old_file() {
        let dir = scratch("abort");
        let (store, key, id, asset, crc32) = store_with_asset(&dir, 100_000);
        let path = dir.join("Talk.galatsa");
        fs::write(&path, b"old").unwrap();
        let saves = Saves::new();
        for stop in 0..6 {
            let number = saves.begin(&path).unwrap();
            let mut calls = 0;
            let mut go = || {
                calls += 1;
                calls <= stop
            };
            if go() {
                saves.bytes(number, b"head").unwrap();
            }
            if go() {
                saves
                    .asset(number, &store, &key, &id, 100_000, crc32, 0, 50_000)
                    .unwrap();
            }
            if go() {
                saves
                    .asset(number, &store, &key, &id, 100_000, crc32, 50_000, 100_000)
                    .unwrap();
            }
            if go() {
                saves.check(number, 10).unwrap();
            }
            if go() {
                saves.check(number, CHECK_BUDGET).unwrap();
            }
            saves.abort(number);
            assert_eq!(fs::read(&path).unwrap(), b"old", "stopped after {stop}");
            assert_eq!(temporaries(&dir), 0);
        }
        let _ = asset;
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_new_file_is_made_and_a_users_link_and_permissions_kept() {
        let dir = scratch("new");
        let (store, key, id, asset, crc32) = store_with_asset(&dir, 10_000);
        let saves = Saves::new();
        let save = |path: &Path| {
            let number = saves.begin(path).unwrap();
            save_all(&saves, number, &store, &key, &id, &asset, crc32, 4096).unwrap();
            saves.check(number, CHECK_BUDGET).unwrap();
            saves.finish(number).unwrap();
        };
        let fresh = dir.join("New.galatsa");
        save(&fresh);
        assert_eq!(fs::metadata(&fresh).unwrap().len(), 8 + 10_000);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let real = dir.join("real.galatsa");
            fs::write(&real, b"old").unwrap();
            fs::set_permissions(&real, fs::Permissions::from_mode(0o600)).unwrap();
            let link = dir.join("link.galatsa");
            std::os::unix::fs::symlink(&real, &link).unwrap();
            save(&link);
            assert!(fs::symlink_metadata(&link)
                .unwrap()
                .file_type()
                .is_symlink());
            assert_eq!(fs::metadata(&real).unwrap().len(), 8 + 10_000);
            assert_eq!(
                fs::metadata(&real).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        fs::remove_dir_all(dir).unwrap();
    }

    /// A writer that fails past a given length, as a file system with a
    /// limit does.
    struct Limited {
        length: u64,
        limit: u64,
        error: fn() -> io::Error,
    }

    impl Write for Limited {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if self.length >= self.limit {
                return Err((self.error)());
            }
            let n = (bytes.len() as u64).min(self.limit - self.length);
            self.length += n;
            Ok(n as usize)
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn a_write_that_fails_where_the_file_reaches_4_gib_is_the_file_systems_limit() {
        // FAT32 on a system that says "disk full" at its limit.
        let mut inner = Limited {
            length: FAT32_MAX_FILE - 100,
            limit: FAT32_MAX_FILE,
            error: || io::Error::other("no space left"),
        };
        let mut at = FAT32_MAX_FILE - 100;
        let mut to = Counted {
            inner: &mut inner,
            at: &mut at,
        };
        let error = to.write_all(&[0u8; 1000]).unwrap_err();
        assert!(write_error(error).starts_with(FILE_SYSTEM_LIMIT));
        // A system that says "file too large" (EFBIG), wherever.
        let mut inner = Limited {
            length: 0,
            limit: 10,
            error: || io::Error::from(ErrorKind::FileTooLarge),
        };
        let mut at = 0;
        let mut to = Counted {
            inner: &mut inner,
            at: &mut at,
        };
        let error = to.write_all(&[0u8; 20]).unwrap_err();
        assert!(write_error(error).starts_with(FILE_SYSTEM_LIMIT));
        // A full disk elsewhere is a full disk.
        let mut inner = Limited {
            length: 0,
            limit: 10,
            error: || io::Error::other("no space left"),
        };
        let mut at = 0;
        let mut to = Counted {
            inner: &mut inner,
            at: &mut at,
        };
        let error = to.write_all(&[0u8; 20]).unwrap_err();
        assert!(!write_error(error).starts_with(FILE_SYSTEM_LIMIT));
    }

    #[test]
    fn a_users_file_is_read_a_range_at_a_time() {
        let dir = scratch("range");
        let path = dir.join("Talk.galatsa");
        fs::write(&path, b"0123456789").unwrap();
        assert_eq!(read_range(&path, 2, 5, 100).unwrap(), b"234");
        assert_eq!(read_range(&path, 8, 50, 100).unwrap(), b"89");
        assert_eq!(read_range(&path, 5, 5, 100).unwrap(), b"");
        assert!(read_range(&path, 0, 101, 100).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
