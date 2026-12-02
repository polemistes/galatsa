// SPDX-License-Identifier: GPL-3.0-or-later

//! Windows: the app shows its page in Microsoft's WebView2, which comes with
//! Windows 11 and is on nearly every Windows 10 (Microsoft's distribution
//! guide). Where it is missing, say so plainly and end, instead of a window
//! that never comes (docs/adr/0041-windows-macos.md). The installer fetches
//! it; the portable edition cannot, so this is what a user of the portable
//! edition on such a machine sees.

/// Where to get WebView2 (Microsoft's page for end users).
const WEBVIEW2_URL: &str = "https://developer.microsoft.com/microsoft-edge/webview2/consumer/";

const NB: &str = "Galatsa trenger Microsoft Edge WebView2 for å vise seg, og den finnes ikke på denne maskina.\n\nWebView2 følger med Windows 11 og de fleste Windows 10. Den kan lastes ned gratis fra Microsoft:";
const EN: &str = "Galatsa needs Microsoft Edge WebView2 to show itself, and it is not on this computer.\n\nWebView2 comes with Windows 11 and most Windows 10. It can be downloaded free from Microsoft:";

/// True when a WebView2 runtime is there to use.
pub fn webview_present() -> bool {
    tauri::webview_version().is_ok_and(|v| !v.trim().is_empty())
}

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(
        hwnd: *mut core::ffi::c_void,
        text: *const u16,
        caption: *const u16,
        kind: u32,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetUserDefaultUILanguage() -> u16;
}

/// Says that WebView2 is missing: on the error stream, and in a message box
/// unless the app runs its checks (nobody is there to close the box).
pub fn tell_missing() {
    // The primary language of the user's interface; 0x14 is Norwegian.
    // SAFETY: no arguments; returns a LANGID.
    let norwegian = unsafe { GetUserDefaultUILanguage() } & 0x3ff == 0x14;
    let text = format!("{}\n{WEBVIEW2_URL}", if norwegian { NB } else { EN });
    eprintln!("{text}");
    if std::env::var_os("GALATSA_CHECK").is_some() {
        return;
    }
    let wide = |s: &str| {
        s.encode_utf16()
            .chain(std::iter::once(0))
            .collect::<Vec<u16>>()
    };
    let (text, caption) = (wide(&text), wide("Galatsa"));
    // MB_OK | MB_ICONERROR.
    // SAFETY: both strings are NUL-terminated UTF-16 that outlive the call.
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), 0x10);
    }
}
