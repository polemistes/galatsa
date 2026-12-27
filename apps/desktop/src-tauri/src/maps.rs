// SPDX-License-Identifier: GPL-3.0-or-later

//! The fine map data, which is not in the program but beside it
//! (docs/adr/0081-map-data-in-the-editions.md). The page asks for a file of it
//! as for any other of its own, `maps/<name>.<checksum>.gmd`; what the program
//! does not have in itself is looked for in the folders where the editions keep
//! it. Where it is not to be found, Tauri gives the page instead, as for every
//! address it does not know, and the page makes its maps of the coarse data,
//! which is in the program.
//!
//! The checksum in the name is of the content the program was built with, so a
//! package of another version is either the very same file or not found.

use std::borrow::Cow;
use std::path::{Path, PathBuf};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, Assets, Context, Runtime};

/// The page's own files, and the fine map data from the folders.
struct WithMaps<R: Runtime> {
    own: Box<dyn Assets<R>>,
    folders: Vec<PathBuf>,
}

impl<R: Runtime> Assets<R> for WithMaps<R> {
    fn setup(&self, app: &App<R>) {
        self.own.setup(app);
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        self.own
            .get(key)
            .or_else(|| read(&self.folders, key.as_ref()).map(Cow::Owned))
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.own.iter()
    }

    fn csp_hashes(
        &self,
        html_path: &AssetKey,
    ) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.own.csp_hashes(html_path)
    }
}

/// While the program's own files are moved from one provider to the other.
struct Nothing;

impl<R: Runtime> Assets<R> for Nothing {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(
        &self,
        _html_path: &AssetKey,
    ) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

/// Lets the page have the map data that lies beside the program.
pub fn add_to<R: Runtime>(context: &mut Context<R>) {
    let folders = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(folders_of))
        .unwrap_or_default();
    let own = context.set_assets(Box::new(Nothing));
    context.set_assets(Box::new(WithMaps { own, folders }));
}

/// Where the map data can be, from the folder the program lies in.
fn folders_of(program: &Path) -> Vec<PathBuf> {
    vec![
        // The portable editions, Windows, and a build that is not installed.
        program.join("maps"),
        // macOS: in Galatsa.app, beside Contents/MacOS.
        program.join("../Resources/maps"),
        // Linux: the package galatsa-map-data, /usr/share for a program in /usr/bin.
        program.join("../share/galatsa/maps"),
    ]
}

/// The bytes of a file the page asked for by `key`, if it is map data and there.
fn read(folders: &[PathBuf], key: &str) -> Option<Vec<u8>> {
    let name = key.strip_prefix("/maps/")?;
    // Names as the build makes them, so no way leads out of the folder.
    let is_name = name.ends_with(".gmd")
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.');
    if !is_name {
        return None;
    }
    folders
        .iter()
        .find_map(|folder| std::fs::read(folder.join(name)).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_data_beside_the_program_and_nothing_else() {
        let root = std::env::temp_dir().join(format!("galatsa-maps-{}", std::process::id()));
        let program = root.join("bin");
        let share = root.join("share/galatsa/maps");
        std::fs::create_dir_all(&program).unwrap();
        std::fs::create_dir_all(&share).unwrap();
        std::fs::write(share.join("land-10m.0a1b.gmd"), b"land").unwrap();
        std::fs::write(share.join("notes.txt"), b"other").unwrap();
        std::fs::write(root.join("outside.gmd"), b"outside").unwrap();
        let folders = folders_of(&program);
        assert_eq!(
            read(&folders, "/maps/land-10m.0a1b.gmd").as_deref(),
            Some(&b"land"[..])
        );
        // A portable copy's own come first.
        std::fs::create_dir_all(program.join("maps")).unwrap();
        std::fs::write(program.join("maps/land-10m.0a1b.gmd"), b"own").unwrap();
        assert_eq!(
            read(&folders, "/maps/land-10m.0a1b.gmd").as_deref(),
            Some(&b"own"[..])
        );
        for key in [
            "/maps/land-10m.ffff.gmd",
            "/maps/notes.txt",
            "/maps/../../../outside.gmd",
            "/maps/..%2Foutside.gmd",
            "/maps/a/b.gmd",
            "/maps/a\\b.gmd",
            "/maps/.gmd",
            "/assets/land-10m.0a1b.gmd",
            "/index.html",
        ] {
            assert_eq!(read(&folders, key), None, "{key}");
        }
        std::fs::remove_dir_all(&root).unwrap();
    }
}
