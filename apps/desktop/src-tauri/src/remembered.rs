// SPDX-License-Identifier: GPL-3.0-or-later

//! What the app remembers between runs (docs/adr/0039-desktop-integration.md),
//! as JSON in the data folder, written atomically:
//!
//! - `recent.json`: the files opened or saved lately, newest first, at most
//!   `RECENT_KEPT`. Only paths the user chose are put in (the page cannot add
//!   one), so opening one again needs no new choice.
//! - `window.json`: the window's size, place and whether it was maximised.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// How many recent files are kept (as the web edition's list).
pub const RECENT_KEPT: usize = 10;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RecentFile {
    pub path: String,
    pub name: String,
    /// Milliseconds since 1970.
    pub at: f64,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct WindowPlace {
    pub width: f64,
    pub height: f64,
    pub x: f64,
    pub y: f64,
    pub maximized: bool,
}

fn read<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn write<T: Serialize>(path: &Path, value: &T) {
    if let Ok(bytes) = serde_json::to_vec_pretty(value) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        // Remembering is a convenience: a failed write is not an error.
        let _ = crate::store::replace_file(path, &bytes);
    }
}

pub struct Remembered {
    dir: PathBuf,
}

impl Remembered {
    pub fn new(dir: PathBuf) -> Remembered {
        Remembered { dir }
    }

    pub fn recent(&self) -> Vec<RecentFile> {
        read(&self.dir.join("recent.json")).unwrap_or_default()
    }

    /// Notes a file as opened or saved now: first in the list, once.
    pub fn add_recent(&self, path: &Path, now: f64) -> Vec<RecentFile> {
        let text = path.to_string_lossy().into_owned();
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| text.clone());
        let mut list: Vec<RecentFile> = self
            .recent()
            .into_iter()
            .filter(|f| f.path != text)
            .collect();
        list.insert(
            0,
            RecentFile {
                path: text,
                name,
                at: now,
            },
        );
        list.truncate(RECENT_KEPT);
        write(&self.dir.join("recent.json"), &list);
        list
    }

    pub fn remove_recent(&self, path: &str) -> Vec<RecentFile> {
        let list: Vec<RecentFile> = self
            .recent()
            .into_iter()
            .filter(|f| f.path != path)
            .collect();
        write(&self.dir.join("recent.json"), &list);
        list
    }

    pub fn window(&self) -> Option<WindowPlace> {
        read::<WindowPlace>(&self.dir.join("window.json")).filter(|w| {
            w.width >= 400.0 && w.height >= 300.0 && w.width.is_finite() && w.height.is_finite()
        })
    }

    pub fn set_window(&self, place: WindowPlace) {
        write(&self.dir.join("window.json"), &place);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("galatsa-remembered-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn recent_files_newest_first_once_and_at_most_ten() {
        let r = Remembered::new(scratch("recent"));
        for i in 0..12 {
            r.add_recent(Path::new(&format!("/talks/{i}.galatsa")), i as f64);
        }
        let list = r.add_recent(Path::new("/talks/5.galatsa"), 99.0);
        assert_eq!(list.len(), RECENT_KEPT);
        assert_eq!(list[0].path, "/talks/5.galatsa");
        assert_eq!(list[0].name, "5.galatsa");
        assert_eq!(
            list.iter().filter(|f| f.path == "/talks/5.galatsa").count(),
            1
        );
        assert_eq!(list[1].path, "/talks/11.galatsa");
        let list = r.remove_recent("/talks/5.galatsa");
        assert!(list.iter().all(|f| f.path != "/talks/5.galatsa"));
        assert_eq!(Remembered::new(r.dir.clone()).recent(), list);
        std::fs::remove_dir_all(&r.dir).unwrap();
    }

    #[test]
    fn the_window_is_remembered_unless_it_makes_no_sense() {
        let r = Remembered::new(scratch("window"));
        assert_eq!(r.window(), None);
        let place = WindowPlace {
            width: 1200.0,
            height: 800.0,
            x: 10.0,
            y: 20.0,
            maximized: false,
        };
        r.set_window(place);
        assert_eq!(r.window(), Some(place));
        r.set_window(WindowPlace {
            width: 10.0,
            ..place
        });
        assert_eq!(r.window(), None);
        std::fs::remove_dir_all(&r.dir).unwrap();
    }
}
