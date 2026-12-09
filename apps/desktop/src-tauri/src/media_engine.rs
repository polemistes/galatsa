// SPDX-License-Identifier: GPL-3.0-or-later

//! Whether WebKitGTK can play videos and sounds on this machine (Linux): it
//! plays them through the system's GStreamer, and where GStreamer's plugins
//! are missing, its page process stops answering at the first media element
//! (seen in clean containers: "GStreamer element autoaudiosink not found").
//! The page asks at the start and, where something is missing, makes no
//! media element and tells the user what to install (docs/adr/0040).
//!
//! The plugins looked for, by their files (checked on Arch Linux with
//! `pacman -Qo`): `libgstplayback.so` (playbin, in the base plugins) and
//! `libgstautodetect.so` (the automatic sound and picture outputs, in the
//! "good" plugins, which also have WebM's VP8 and VP9).

use std::path::{Path, PathBuf};

/// A plugin WebKitGTK needs, and the packages it is in: Debian and Ubuntu,
/// Fedora, Arch.
pub const NEEDED: [(&str, &str); 2] = [
    (
        "libgstplayback.so",
        "gstreamer1.0-plugins-base / gstreamer1-plugins-base / gst-plugins-base-libs",
    ),
    (
        "libgstautodetect.so",
        "gstreamer1.0-plugins-good / gstreamer1-plugins-good / gst-plugins-good",
    ),
];

/// The folders GStreamer looks for plugins in: its environment's, then the
/// distributions' usual ones.
fn plugin_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for key in [
        "GST_PLUGIN_SYSTEM_PATH_1_0",
        "GST_PLUGIN_PATH_1_0",
        "GST_PLUGIN_PATH",
    ] {
        if let Some(value) = std::env::var_os(key) {
            dirs.extend(std::env::split_paths(&value));
        }
    }
    for dir in [
        "/usr/lib/gstreamer-1.0",
        "/usr/lib64/gstreamer-1.0",
        "/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
        "/usr/lib/aarch64-linux-gnu/gstreamer-1.0",
        "/usr/local/lib/gstreamer-1.0",
    ] {
        dirs.push(PathBuf::from(dir));
    }
    dirs
}

/// The packages of the plugins that are in none of `dirs`.
pub fn missing_in(dirs: &[PathBuf]) -> Vec<String> {
    NEEDED
        .iter()
        .filter(|(file, _)| !dirs.iter().any(|d| Path::new(d).join(file).is_file()))
        .map(|(_, package)| package.to_string())
        .collect()
}

/// What is missing on this machine for videos and sounds; empty where
/// nothing is, and always on Windows and macOS, whose web views play them
/// themselves.
pub fn missing() -> Vec<String> {
    if cfg!(target_os = "linux") {
        missing_in(&plugin_dirs())
    } else {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn names_what_is_missing() {
        let dir = std::env::temp_dir().join(format!("galatsa-gst-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let dirs = vec![dir.clone()];
        assert_eq!(missing_in(&dirs).len(), 2);
        fs::write(dir.join("libgstplayback.so"), b"").unwrap();
        let left = missing_in(&dirs);
        assert_eq!(left.len(), 1);
        assert!(left[0].contains("plugins-good"));
        fs::write(dir.join("libgstautodetect.so"), b"").unwrap();
        assert!(missing_in(&dirs).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
