// SPDX-License-Identifier: GPL-3.0-or-later

//! The page's own small settings (the language, the user's settings) for the
//! portable edition on macOS (docs/adr/0041-windows-macos.md).
//!
//! The page keeps them in `localStorage`. WebKitGTK and WebView2 keep that in
//! the web view's data folder, which the app puts in `galatsa-data`; macOS's
//! WebKit keeps it in `~/Library/WebKit/<app>` whatever the app asks. So the
//! portable edition on macOS runs its web view without storage on disk, and
//! `localStorage` is replaced, before the page's scripts run, by one kept in
//! `galatsa-data/settings.json`: read once at the start, and written whole
//! after each change, in order (a numbered write older than the last one
//! written is dropped).

use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub struct Settings {
    path: PathBuf,
    /// The number of the last write.
    last: Mutex<u64>,
}

impl Settings {
    pub fn new(data: &Path) -> Settings {
        Settings {
            path: data.join("settings.json"),
            last: Mutex::new(0),
        }
    }

    /// The settings as a JSON object of strings; `{}` when there are none or
    /// the file cannot be read as such.
    pub fn read(&self) -> String {
        std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|text| valid(&text).then_some(text))
            .unwrap_or_else(|| "{}".into())
    }

    /// Writes the settings, unless a later write has been made.
    pub fn write(&self, seq: u64, text: &str) -> Result<(), String> {
        if !valid(text) {
            return Err("settings: not an object of strings".into());
        }
        let mut last = self.last.lock().map_err(|e| e.to_string())?;
        if seq <= *last {
            return Ok(());
        }
        crate::store::replace_file(&self.path, text.as_bytes()).map_err(|e| e.to_string())?;
        *last = seq;
        Ok(())
    }

    /// The script that puts the settings in place of `localStorage`.
    pub fn script(&self) -> String {
        SCRIPT.replace("__INITIAL__", &self.read())
    }
}

/// A JSON object whose values are all strings.
fn valid(text: &str) -> bool {
    serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(text)
        .is_ok_and(|map| map.values().all(|v| v.is_string()))
}

const SCRIPT: &str = r#"(() => {
  const data = new Map(Object.entries(__INITIAL__));
  let seq = 0;
  const save = () => {
    const text = JSON.stringify(Object.fromEntries(data));
    const n = ++seq;
    window.__galatsaSettingsSaved = window.__TAURI_INTERNALS__
      .invoke("settings_save", { seq: n, text })
      .catch((error) => console.error("settings not saved", error));
  };
  const storage = {
    get length() { return data.size; },
    key(i) { return [...data.keys()][i] ?? null; },
    getItem(key) { key = String(key); return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(String(key), String(value)); save(); },
    removeItem(key) { if (data.delete(String(key))) save(); },
    clear() { data.clear(); save(); },
  };
  Object.defineProperty(window, "localStorage", { configurable: true, get: () => storage });
})();"#;

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("galatsa-settings-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn settings_are_kept_and_an_older_write_is_dropped() {
        let dir = folder("kept");
        let settings = Settings::new(&dir);
        assert_eq!(settings.read(), "{}");
        settings.write(2, r#"{"a":"2"}"#).unwrap();
        settings.write(1, r#"{"a":"1"}"#).unwrap();
        assert_eq!(Settings::new(&dir).read(), r#"{"a":"2"}"#);
        assert!(settings.write(3, r#"{"a":3}"#).is_err());
        assert!(settings
            .script()
            .contains(r#"new Map(Object.entries({"a":"2"}))"#));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_damaged_file_gives_no_settings() {
        let dir = folder("damaged");
        std::fs::write(dir.join("settings.json"), "{not json").unwrap();
        assert_eq!(Settings::new(&dir).read(), "{}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
