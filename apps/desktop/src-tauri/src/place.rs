// SPDX-License-Identifier: GPL-3.0-or-later

//! Where the program lies, as the user put it: the folder in which a
//! portable copy keeps its `galatsa-data` (docs/adr/0041-windows-macos.md).
//!
//! - Linux and Windows: the program's own folder.
//! - macOS: the folder that holds `Galatsa.app`, not a folder inside the
//!   bundle (the bundle is sealed by its signature). An app that was
//!   downloaded and not moved may be run by macOS from a random, read-only
//!   place ("Gatekeeper path randomisation", or App Translocation); then the
//!   place it was copied from is asked of the system, so that `galatsa-data`
//!   next to it is still found.

use std::path::{Path, PathBuf};

/// The folder the program lies in, as the user put it.
pub fn program_folder() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.to_path_buf();
    #[cfg(target_os = "macos")]
    if let Some(app) = bundle_of(&dir) {
        let app = macos::untranslocated(&app).unwrap_or(app);
        return app.parent().map(Path::to_path_buf);
    }
    Some(dir)
}

/// The `.app` bundle a program folder (`X.app/Contents/MacOS`) belongs to.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn bundle_of(dir: &Path) -> Option<PathBuf> {
    let contents = dir.parent()?;
    let app = contents.parent()?;
    let is_bundle = dir.file_name()? == "MacOS"
        && contents.file_name()? == "Contents"
        && app.extension()? == "app";
    is_bundle.then(|| app.to_path_buf())
}

#[cfg(target_os = "macos")]
mod macos {
    //! The original place of a translocated app. Apple offers no supported
    //! way to ask (Apple's developer forums); the Security framework has
    //! `SecTranslocateCreateOriginalPathForURL`, looked up when needed so
    //! that a system without it only loses the portable data folder.

    use std::ffi::{c_void, CStr};
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Path, PathBuf};

    type CFTypeRef = *const c_void;
    type CFURLRef = *const c_void;
    type CFAllocatorRef = *const c_void;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFURLCreateFromFileSystemRepresentation(
            allocator: CFAllocatorRef,
            buffer: *const u8,
            length: isize,
            is_directory: u8,
        ) -> CFURLRef;
        fn CFURLGetFileSystemRepresentation(
            url: CFURLRef,
            resolve_against_base: u8,
            buffer: *mut u8,
            max_length: isize,
        ) -> u8;
        fn CFRelease(cf: CFTypeRef);
    }

    type OriginalPath = unsafe extern "C" fn(CFURLRef, *mut *const c_void) -> CFURLRef;

    const SECURITY: &CStr = c"/System/Library/Frameworks/Security.framework/Security";
    const ORIGINAL: &CStr = c"SecTranslocateCreateOriginalPathForURL";

    /// The place `app` was copied from, if macOS runs it translocated.
    pub fn untranslocated(app: &Path) -> Option<PathBuf> {
        // Translocated apps run from .../AppTranslocation/<id>/d/X.app.
        if !app
            .components()
            .any(|c| c.as_os_str() == "AppTranslocation")
        {
            return None;
        }
        // SAFETY: dlopen/dlsym with valid C strings; the symbol has the
        // signature Apple's 10.12 SDK declared (SecTranslocate.h); every
        // CF object created here is released.
        unsafe {
            let lib = libc::dlopen(SECURITY.as_ptr(), libc::RTLD_LAZY);
            if lib.is_null() {
                return None;
            }
            let sym = libc::dlsym(lib, ORIGINAL.as_ptr());
            if sym.is_null() {
                return None;
            }
            let original: OriginalPath = std::mem::transmute(sym);
            let bytes = app.as_os_str().as_bytes();
            let url = CFURLCreateFromFileSystemRepresentation(
                std::ptr::null(),
                bytes.as_ptr(),
                bytes.len() as isize,
                1,
            );
            if url.is_null() {
                return None;
            }
            let found = original(url, std::ptr::null_mut());
            CFRelease(url);
            if found.is_null() {
                return None;
            }
            let mut buf = vec![0u8; 4096];
            let ok =
                CFURLGetFileSystemRepresentation(found, 1, buf.as_mut_ptr(), buf.len() as isize);
            CFRelease(found);
            if ok == 0 {
                return None;
            }
            let end = buf.iter().position(|&b| b == 0)?;
            Some(PathBuf::from(std::ffi::OsStr::from_bytes(&buf[..end])))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bundle_is_known_by_its_folders() {
        let dir = Path::new("/Volumes/STICK/galatsa/Galatsa.app/Contents/MacOS");
        assert_eq!(
            bundle_of(dir),
            Some(PathBuf::from("/Volumes/STICK/galatsa/Galatsa.app"))
        );
        assert_eq!(bundle_of(Path::new("/usr/bin")), None);
        assert_eq!(bundle_of(Path::new("/x/Galatsa/Contents/MacOS")), None);
    }

    #[test]
    fn the_program_folder_is_found() {
        assert!(program_folder().is_some());
    }
}
