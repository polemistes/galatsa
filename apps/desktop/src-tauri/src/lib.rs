// SPDX-License-Identifier: GPL-3.0-or-later

//! Galatsa's desktop app (docs/adr/0036-desktop-shell.md): the web edition's
//! page in the system's web view, and what a page cannot do itself:
//!
//! - the store on the file system (`store.rs`), in the library folder;
//! - the user's files, through the system's dialogs, written atomically, and
//!   readable and writable only once the user chose them (a dialog, the
//!   command line, or a file given to the running program);
//! - one running program: a second start gives its files to the first;
//! - full screen through the window (WebKitGTK leaves its own, 0015);
//! - the folder of media files beside a presentation file
//!   (`media_folder.rs`, docs/adr/0069), known only when the user picked it
//!   or it is beside a file the user chose;
//! - the fine map data, which lies beside the program (`maps.rs`,
//!   docs/adr/0081).
//!
//! The data folder, in order: `GALATSA_DATA_DIR` (the library is its `library` folder); a folder
//! `galatsa-data` next to the program (the portable edition: the program
//! and its library move together; on macOS next to `Galatsa.app`, see
//! `place.rs`); the system's folder for app data.
//!
//! The page is in the program, and the app asks nobody for anything by
//! itself. Its content security policy allows no other origin than the two
//! services the page fetches map data from when the user asks for it
//! (docs/adr/0088, 0089), and videos and sounds played from the program's
//! own server on 127.0.0.1 (`media_server.rs`, docs/adr/0068).

mod maps;
mod media_engine;
mod media_folder;
mod media_server;
mod memory;
mod place;
mod remembered;
mod settings;
mod store;
mod userfile;
#[cfg(windows)]
mod webview_check;

use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
#[cfg(target_os = "macos")]
use tauri::RunEvent;
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, State, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

/// What the app calls itself to those the page asks for map data. A web view
/// says that it is a browser; the services ask to know which program it is
/// (docs/adr/0089). Nothing about the user or the machine beyond the kind of
/// system, as every browser says.
fn user_agent() -> String {
    let web_view = tauri::webview_version().unwrap_or_default();
    format!(
        "Galatsa/{} ({}; web view {})",
        env!("CARGO_PKG_VERSION"),
        if cfg!(target_os = "macos") {
            "Mac"
        } else if cfg!(windows) {
            "Windows"
        } else {
            "Linux"
        },
        web_view.trim(),
    )
}

/// Counts the notes windows, for their labels.
static NOTES_WINDOWS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// The folder next to the program that makes it portable.
const PORTABLE_DIR: &str = "galatsa-data";

struct Shared {
    store: store::Store,
    /// The user's files the page may read and write: those the user chose.
    granted: Mutex<HashSet<PathBuf>>,
    /// Files given at the start or by a second start, not yet taken.
    pending: Mutex<Vec<String>>,
    /// Recent files and the window's place (`remembered.rs`).
    remembered: remembered::Remembered,
    /// Closing has been asked for, and the page asked about it.
    close_asked: AtomicBool,
    /// The page said the window may close.
    may_close: AtomicBool,
    /// The memory of the whole program, for the users' measurement.
    sampler: Mutex<memory::Sampler>,
    /// The page's settings in the data folder, in place of the web view's
    /// storage (the portable edition on macOS, `settings.rs`).
    settings: Option<settings::Settings>,
    /// Where the main window was before a presentation moved it to the
    /// audience's screen.
    home: Mutex<Option<Home>>,
    /// Saves to the user's files in progress (`userfile.rs`).
    saves: userfile::Saves,
    /// Videos and sounds played from the disk (`media_server.rs`), started
    /// when the first is played.
    media: media_server::LazyMediaServer,
    /// The media folders the page may use (`media_folder.rs`).
    folders: media_folder::MediaFolders,
}

fn env(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|v| !v.trim().is_empty())
}

/// The folder for the library and the web view's own data, and whether it
/// is a portable copy's.
fn data_dir(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    if let Some(dir) = env("GALATSA_DATA_DIR") {
        return Ok((PathBuf::from(dir), false));
    }
    // The memory measurement works in a library of its own.
    if std::env::args().any(|a| a == "--measure") {
        let dir = std::env::temp_dir().join(format!("galatsa-measure-{}", std::process::id()));
        return Ok((dir, false));
    }
    if let Some(dir) = place::program_folder()
        .map(|d| d.join(PORTABLE_DIR))
        .filter(|d| d.is_dir())
    {
        return Ok((dir, true));
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok((dir, false))
}

/// The files named on a command line: every argument after the program that
/// is not an option, made absolute against `cwd`.
fn files_in(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| {
            let p = PathBuf::from(a);
            if p.is_absolute() {
                p
            } else {
                cwd.join(p)
            }
        })
        .collect()
}

fn path_text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

impl Shared {
    fn grant(&self, path: &Path) {
        if let Ok(mut granted) = self.granted.lock() {
            granted.insert(path.to_path_buf());
        }
    }

    fn granted(&self, path: &str) -> Result<PathBuf, String> {
        let path = PathBuf::from(path);
        let ok = self
            .granted
            .lock()
            .map_err(|e| e.to_string())?
            .contains(&path);
        if ok {
            Ok(path)
        } else {
            Err(format!("not chosen by the user: {}", path_text(&path)))
        }
    }

    /// Notes files from a command line for the page to open.
    fn give(&self, files: Vec<PathBuf>) -> Vec<String> {
        let texts: Vec<String> = files.iter().map(|p| path_text(p)).collect();
        for file in &files {
            self.grant(file);
        }
        if let Ok(mut pending) = self.pending.lock() {
            pending.extend(texts.iter().cloned());
        }
        texts
    }
}

// --- The store ----------------------------------------------------------------

/// A header's value, percent-decoded (the page encodes keys and paths with
/// encodeURIComponent, since header values are ASCII).
fn header(request: &Request<'_>, name: &str) -> Result<String, String> {
    let raw = request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| format!("missing header {name}"))?;
    percent_decode(raw)
}

fn percent_decode(text: &str) -> Result<String, String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = text.get(i + 1..i + 3).ok_or("bad escape")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|e| e.to_string())?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}

/// The bytes a call carries: the raw body over Tauri's own protocol, or, when
/// Tauri has fallen back to postMessage for the rest of the session (after a
/// call over the protocol failed), the same bytes as a JSON array of numbers.
fn body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(value) => bytes_of_json(value),
    }
}

fn bytes_of_json(value: &serde_json::Value) -> Result<Vec<u8>, String> {
    let list = value.as_array().ok_or("expected bytes")?;
    list.iter()
        .map(|v| {
            v.as_u64()
                .filter(|n| *n <= 255)
                .map(|n| n as u8)
                .ok_or_else(|| "expected bytes".to_string())
        })
        .collect()
}

/// The key's bytes; an error "absent" if there are none.
#[tauri::command]
async fn store_read(request: Request<'_>, shared: State<'_, Shared>) -> Result<Response, String> {
    let key = header(&request, "x-key")?;
    match shared.store.read(&key)? {
        Some(bytes) => Ok(Response::new(bytes)),
        None => Err("absent".into()),
    }
}

#[tauri::command]
async fn store_list(prefix: String, shared: State<'_, Shared>) -> Result<Vec<String>, String> {
    shared.store.list(&prefix)
}

#[tauri::command]
async fn store_write(request: Request<'_>, shared: State<'_, Shared>) -> Result<(), String> {
    let key = header(&request, "x-key")?;
    shared.store.write(&key, &body(&request)?)
}

#[tauri::command]
async fn store_create(request: Request<'_>, shared: State<'_, Shared>) -> Result<bool, String> {
    let key = header(&request, "x-key")?;
    shared.store.create(&key, &body(&request)?)
}

#[tauri::command]
async fn store_remove(keys: Vec<String>, shared: State<'_, Shared>) -> Result<(), String> {
    shared.store.remove(&keys)
}

/// The key's size in bytes, without reading it; null if absent.
#[tauri::command]
async fn store_size(key: String, shared: State<'_, Shared>) -> Result<Option<u64>, String> {
    shared.store.size(&key)
}

/// A part of the key's bytes (headers `x-key`, `x-start`, `x-end`); an
/// error "absent" if there are none.
#[tauri::command]
async fn store_read_range(
    request: Request<'_>,
    shared: State<'_, Shared>,
) -> Result<Response, String> {
    let key = header(&request, "x-key")?;
    let number = |name: &str| -> Result<u64, String> {
        header(&request, name)?
            .parse::<u64>()
            .map_err(|e| format!("{name}: {e}"))
    };
    match shared
        .store
        .read_range(&key, number("x-start")?, number("x-end")?)?
    {
        Some(bytes) => Ok(Response::new(bytes)),
        None => Err("absent".into()),
    }
}

/// True for the key of an asset in the store, `doc/<slot>/a/sha256-<hex>`
/// (packages/storage, `layout.ts`): only assets are played from the disk.
fn is_asset_key(key: &str) -> bool {
    let parts: Vec<&str> = key.split('/').collect();
    store::check_key(key).is_ok()
        && parts.len() == 4
        && parts[0] == "doc"
        && parts[2] == "a"
        && parts[3].strip_prefix("sha256-").is_some_and(|hex| {
            hex.len() == 64
                && hex
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
}

/// The origin of the page in `window`, as a request from it names it
/// (`tauri://localhost`, `http://tauri.localhost` on Windows, the address
/// of the development server).
fn page_origin(window: &tauri::WebviewWindow) -> String {
    match window.url() {
        Ok(url) => match (url.host_str(), url.port()) {
            (Some(host), Some(port)) => format!("{}://{host}:{port}", url.scheme()),
            (Some(host), None) => format!("{}://{host}", url.scheme()),
            _ => url.scheme().to_string(),
        },
        Err(_) => String::new(),
    }
}

/// An address the page's player reads an asset's file from, straight from
/// the disk (docs/adr/0068), with the media type the asset's description
/// gives (never its file's name, which ends in `.k`); null if the store has
/// no such asset. Release it with `media_release` when no player uses it.
#[tauri::command]
fn media_url(
    key: String,
    media_type: String,
    window: tauri::WebviewWindow,
    shared: State<'_, Shared>,
) -> Result<Option<String>, String> {
    if !is_asset_key(&key) {
        return Err(format!("not an asset: {key:?}"));
    }
    media_server::check_media_type(&media_type)?;
    let Some(path) = shared.store.existing_path(&key)? else {
        return Ok(None);
    };
    let origin = || page_origin(&window);
    shared.media.register(origin, path, &media_type).map(Some)
}

/// Releases an address `media_url` gave.
#[tauri::command]
fn media_release(url: String, shared: State<'_, Shared>) {
    shared.media.release(&url);
}

/// The measurement's other ways to the file an address of `media_url`
/// names (docs/adr/0068): the app's own URL scheme and a file address.
/// Only in a build for the measurement (`measure-play`).
#[tauri::command]
fn media_measure_urls(url: String, shared: State<'_, Shared>) -> Result<serde_json::Value, String> {
    #[cfg(feature = "measure-play")]
    {
        let path = url
            .strip_prefix("http://127.0.0.1:")
            .and_then(|rest| rest.find('/').map(|at| rest[at..].to_string()))
            .ok_or("not an address of the server")?;
        let (file, _) = shared.media.find(&path).ok_or("not registered")?;
        let scheme = if cfg!(windows) {
            format!("http://galatsa-media.localhost{path}")
        } else {
            format!("galatsa-media://localhost{path}")
        };
        let file = tauri::Url::from_file_path(&file)
            .map(|u| u.to_string())
            .map_err(|_| "no file address")?;
        Ok(serde_json::json!({ "scheme": scheme, "file": file }))
    }
    #[cfg(not(feature = "measure-play"))]
    {
        let _ = (url, shared);
        Err("not in this build".into())
    }
}

/// The app's own URL scheme for media, for the measurement only
/// (`measure-play`, docs/adr/0068): the registered file a range at a time,
/// at most 4 MiB per answer, as Tauri's asset protocol does.
#[cfg(feature = "measure-play")]
fn media_scheme(
    app: &AppHandle,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    use tauri::http::Response;
    const MOST: u64 = 4 * 1024 * 1024;
    let shared = app.state::<Shared>();
    let origin = shared.media.origin().unwrap_or_default();
    let empty = |status: u16| {
        Response::builder()
            .status(status)
            .body(Vec::new())
            .unwrap_or_default()
    };
    let Some((path, media_type)) = shared.media.find(request.uri().path()) else {
        return empty(404);
    };
    let Ok(mut file) = std::fs::File::open(&path) else {
        return empty(404);
    };
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let range = request.headers().get("range").and_then(|v| v.to_str().ok());
    let (status, start, end) = match media_server::wanted(range, size) {
        media_server::Wanted::Whole if size <= MOST => (200, 0, size),
        media_server::Wanted::Whole => (206, 0, MOST),
        media_server::Wanted::Part(start, last) => (206, start, (last + 1).min(start + MOST)),
        media_server::Wanted::Unsatisfiable => {
            return Response::builder()
                .status(416)
                .header("Content-Range", format!("bytes */{size}"))
                .header("Access-Control-Allow-Origin", origin)
                .body(Vec::new())
                .unwrap_or_default();
        }
    };
    let mut body = Vec::new();
    if file.seek(SeekFrom::Start(start)).is_err()
        || file.take(end - start).read_to_end(&mut body).is_err()
    {
        return empty(404);
    }
    let mut response = Response::builder()
        .status(status)
        .header("Content-Type", media_type)
        .header("Accept-Ranges", "bytes")
        .header("Access-Control-Allow-Origin", origin)
        .header("Content-Length", body.len().to_string());
    if status == 206 {
        response = response.header(
            "Content-Range",
            format!("bytes {start}-{}/{size}", start + body.len() as u64 - 1),
        );
    }
    response.body(body).unwrap_or_default()
}

/// Begins writing a key a piece at a time if it is absent: the write's
/// number, or null if the key is there (docs/adr/0006, section 3).
#[tauri::command]
async fn store_begin(key: String, shared: State<'_, Shared>) -> Result<Option<u64>, String> {
    shared.store.begin(&key)
}

/// One piece of a write (header `x-write`: its number; the bytes as the body).
#[tauri::command]
async fn store_append(request: Request<'_>, shared: State<'_, Shared>) -> Result<(), String> {
    let number = header(&request, "x-write")?
        .parse::<u64>()
        .map_err(|e| e.to_string())?;
    shared.store.append(number, &body(&request)?)
}

/// Ends a write: true if the key was made, false if it was made meanwhile.
#[tauri::command]
async fn store_commit(write: u64, shared: State<'_, Shared>) -> Result<bool, String> {
    shared.store.commit(write)
}

#[tauri::command]
async fn store_abort(write: u64, shared: State<'_, Shared>) -> Result<(), String> {
    shared.store.abort(write);
    Ok(())
}

/// Copies a part of an asset from a file the user opened into a write begun
/// with `store_begin`, hashing it as it passes: the asset's bytes from
/// `start` up to `end`, where the asset begins at `at` in the file
/// (docs/adr/0067). The page never holds the asset.
#[tauri::command]
async fn store_copy_from_file(
    write: u64,
    path: String,
    at: u64,
    start: u64,
    end: u64,
    shared: State<'_, Shared>,
) -> Result<(), String> {
    let path = match shared.granted(&path) {
        Ok(path) => path,
        Err(e) => {
            shared.store.abort(write);
            return Err(e);
        }
    };
    shared.store.append_from_file(write, &path, at, start, end)
}

/// Ends a write made with `store_copy_from_file`: "made" (with the asset's
/// CRC-32) if its SHA-256 is `id`, "exists" if the key was there, "damaged"
/// (nothing made) if the bytes are not what the id names.
#[derive(Serialize)]
struct CheckedCopy {
    result: &'static str,
    crc32: u32,
}

#[tauri::command]
async fn store_commit_checked(
    write: u64,
    id: String,
    shared: State<'_, Shared>,
) -> Result<CheckedCopy, String> {
    Ok(match shared.store.commit_checked(write, &id)? {
        store::Checked::Made { crc32 } => CheckedCopy {
            result: "made",
            crc32,
        },
        store::Checked::Exists => CheckedCopy {
            result: "exists",
            crc32: 0,
        },
        store::Checked::Damaged => CheckedCopy {
            result: "damaged",
            crc32: 0,
        },
    })
}

/// Copies an asset within the store, checked against its id as it passes
/// (a copy of a presentation: a version, a template): "made" (with its
/// CRC-32 and size), "exists", "damaged" (nothing made) or "missing".
#[derive(Serialize)]
struct CopiedKey {
    result: &'static str,
    crc32: u32,
    size: u64,
}

#[tauri::command]
async fn store_copy_key(
    from: String,
    to: String,
    id: String,
    shared: State<'_, Shared>,
) -> Result<CopiedKey, String> {
    let (result, crc32, size) = match shared.store.copy_checked(&from, &to, &id)? {
        None => ("missing", 0, 0),
        Some((store::Checked::Made { crc32 }, size)) => ("made", crc32, size),
        Some((store::Checked::Exists, size)) => ("exists", 0, size),
        Some((store::Checked::Damaged, size)) => ("damaged", 0, size),
    };
    Ok(CopiedKey {
        result,
        crc32,
        size,
    })
}

/// What this machine lacks to play videos and sounds (`media_engine.rs`):
/// the packages to install; empty where nothing is missing.
#[tauri::command]
fn media_engine() -> Vec<String> {
    media_engine::missing()
}

// --- The media folder beside a file (media_folder.rs, docs/adr/0069) -----------

/// The media folder named `name` beside the file at `path` (one the user
/// chose), made first if `create`; null if it is not there.
#[tauri::command]
async fn media_folder_beside(
    path: String,
    name: String,
    create: bool,
    shared: State<'_, Shared>,
) -> Result<Option<media_folder::FolderInfo>, String> {
    let path = shared.granted(&path)?;
    shared.folders.beside(&path, &name, create)
}

/// The system's dialog to pick a folder ("Point out the folder"); null if
/// cancelled.
#[tauri::command]
async fn media_folder_pick(
    app: AppHandle,
    shared: State<'_, Shared>,
) -> Result<Option<media_folder::FolderInfo>, String> {
    let Some(dir) = app
        .dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
    else {
        return Ok(None);
    };
    shared
        .folders
        .grant(&dir)
        .map(Some)
        .map_err(|e| format!("{}: {e}", path_text(&dir)))
}

#[tauri::command]
async fn media_folder_list(
    folder: u64,
    shared: State<'_, Shared>,
) -> Result<Vec<(String, u64)>, String> {
    shared.folders.list(folder)
}

#[tauri::command]
async fn media_folder_read_range(
    folder: u64,
    name: String,
    start: u64,
    end: u64,
    shared: State<'_, Shared>,
) -> Result<Response, String> {
    shared
        .folders
        .read_range(folder, &name, start, end)
        .map(Response::new)
}

/// An address the page's player reads a media file in a folder from, as
/// `media_url` gives for the store (docs/adr/0068); null if it is not there.
#[tauri::command]
fn media_folder_url(
    folder: u64,
    name: String,
    media_type: String,
    window: tauri::WebviewWindow,
    shared: State<'_, Shared>,
) -> Result<Option<String>, String> {
    media_server::check_media_type(&media_type)?;
    let Some(path) = shared.folders.file(folder, &name)? else {
        return Ok(None);
    };
    let origin = || page_origin(&window);
    shared.media.register(origin, path, &media_type).map(Some)
}

#[derive(Serialize)]
struct Reading {
    reading: u64,
    size: u64,
}

#[tauri::command]
async fn media_folder_digest_begin(
    folder: u64,
    name: String,
    shared: State<'_, Shared>,
) -> Result<Option<Reading>, String> {
    Ok(shared
        .folders
        .digest_begin(folder, &name)?
        .map(|(reading, size)| Reading { reading, size }))
}

#[tauri::command]
async fn media_folder_digest_step(
    reading: u64,
    bytes: u64,
    shared: State<'_, Shared>,
) -> Result<u64, String> {
    shared.folders.digest_step(reading, bytes)
}

#[tauri::command]
async fn media_folder_digest_finish(
    reading: u64,
    shared: State<'_, Shared>,
) -> Result<media_folder::Digest, String> {
    shared.folders.digest_finish(reading)
}

#[tauri::command]
fn media_folder_digest_abort(reading: u64, shared: State<'_, Shared>) {
    shared.folders.digest_abort(reading);
}

#[tauri::command]
async fn media_folder_add_begin(
    folder: u64,
    name: String,
    shared: State<'_, Shared>,
) -> Result<Option<u64>, String> {
    shared.folders.add_begin(folder, &name)
}

#[tauri::command]
async fn media_folder_add_bytes(
    request: Request<'_>,
    shared: State<'_, Shared>,
) -> Result<(), String> {
    let adding: u64 = header(&request, "x-adding")?
        .parse()
        .map_err(|_| "x-adding: not a number")?;
    match body(&request) {
        Ok(bytes) => shared.folders.add_bytes(adding, &bytes),
        Err(e) => {
            shared.folders.add_abort(adding);
            Err(e)
        }
    }
}

/// Copies an asset's bytes from `start` up to `end` from the store's copy
/// into a media file being written: the page never holds them.
#[tauri::command]
async fn media_folder_add_from_store(
    adding: u64,
    key: String,
    start: u64,
    end: u64,
    shared: State<'_, Shared>,
) -> Result<(), String> {
    let path = if is_asset_key(&key) {
        shared.store.existing_path(&key)
    } else {
        Err(format!("not an asset: {key:?}"))
    };
    match path {
        Ok(Some(path)) => shared.folders.add_from_file(adding, &path, start, end),
        Ok(None) => {
            shared.folders.add_abort(adding);
            Err(format!("absent: {key}"))
        }
        Err(e) => {
            shared.folders.add_abort(adding);
            Err(e)
        }
    }
}

/// Copies a media file's bytes from another folder into one being written.
#[tauri::command]
async fn media_folder_add_from_folder(
    adding: u64,
    folder: u64,
    name: String,
    start: u64,
    end: u64,
    shared: State<'_, Shared>,
) -> Result<(), String> {
    match shared.folders.file(folder, &name) {
        Ok(Some(path)) => shared.folders.add_from_file(adding, &path, start, end),
        Ok(None) => {
            shared.folders.add_abort(adding);
            Err(format!("absent: {name}"))
        }
        Err(e) => {
            shared.folders.add_abort(adding);
            Err(e)
        }
    }
}

/// Ends a write to a media folder: "added", "exists" or "damaged".
#[tauri::command]
async fn media_folder_add_commit(
    adding: u64,
    id: String,
    shared: State<'_, Shared>,
) -> Result<&'static str, String> {
    Ok(match shared.folders.add_commit(adding, &id)? {
        media_folder::Added::Named => "added",
        media_folder::Added::Exists => "exists",
        media_folder::Added::Damaged => "damaged",
    })
}

#[tauri::command]
fn media_folder_add_abort(adding: u64, shared: State<'_, Shared>) {
    shared.folders.add_abort(adding);
}

#[tauri::command]
async fn media_folder_set_aside(
    folder: u64,
    name: String,
    shared: State<'_, Shared>,
) -> Result<(), String> {
    shared.folders.set_aside(folder, &name)
}

#[tauri::command]
async fn media_folder_tidy(folder: u64, shared: State<'_, Shared>) -> Result<(), String> {
    shared.folders.tidy(folder)
}

/// Adds a media file's bytes from `start` up to `end` to a write to the
/// store begun with `store_begin`, hashing them as they pass; ended with
/// `store_commit_checked`, which checks them against the id.
#[tauri::command]
async fn store_copy_from_media(
    write: u64,
    folder: u64,
    name: String,
    start: u64,
    end: u64,
    shared: State<'_, Shared>,
) -> Result<(), String> {
    match shared.folders.file(folder, &name) {
        Ok(Some(path)) => shared.store.append_from_file(write, &path, 0, start, end),
        Ok(None) => {
            shared.store.abort(write);
            Err(format!("absent: {name}"))
        }
        Err(e) => {
            shared.store.abort(write);
            Err(e)
        }
    }
}

#[tauri::command]
fn library_folder(shared: State<'_, Shared>) -> String {
    path_text(shared.store.root())
}

// --- The user's files ---------------------------------------------------------

/// The system's dialog to open a file; the path, or None if cancelled.
#[tauri::command]
async fn pick_open(
    app: AppHandle,
    label: String,
    extensions: Vec<String>,
    shared: State<'_, Shared>,
) -> Result<Option<String>, String> {
    let exts: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let picked = app
        .dialog()
        .file()
        .add_filter(label, &exts)
        .blocking_pick_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    shared.grant(&path);
    Ok(Some(path_text(&path)))
}

/// The system's dialog to save a file; the path, or None if cancelled.
#[tauri::command]
async fn pick_save(
    app: AppHandle,
    name: String,
    label: String,
    extensions: Vec<String>,
    shared: State<'_, Shared>,
) -> Result<Option<String>, String> {
    let exts: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let mut dialog = app.dialog().file().set_file_name(&name);
    if !exts.is_empty() {
        dialog = dialog.add_filter(label, &exts);
    }
    let Some(path) = dialog.blocking_save_file().and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    shared.grant(&path);
    Ok(Some(path_text(&path)))
}

#[tauri::command]
async fn file_read(path: String, shared: State<'_, Shared>) -> Result<Response, String> {
    let path = shared.granted(&path)?;
    std::fs::read(&path)
        .map(Response::new)
        .map_err(|e| format!("{}: {e}", path_text(&path)))
}

/// Replaces the file atomically: a temporary file next to it, flushed, then
/// renamed over it.
#[tauri::command]
async fn file_write(request: Request<'_>, shared: State<'_, Shared>) -> Result<(), String> {
    let path = shared.granted(&header(&request, "x-path")?)?;
    store::replace_user_file(&path, &body(&request)?)
        .map_err(|e| format!("{}: {e}", path_text(&path)))
}

/// A part of a file the user chose (`start` up to `end`, at most 64 MiB),
/// for reading a file a piece at a time.
#[tauri::command]
async fn file_read_range(
    path: String,
    start: u64,
    end: u64,
    shared: State<'_, Shared>,
) -> Result<Response, String> {
    let path = shared.granted(&path)?;
    userfile::read_range(&path, start, end, userfile::CHECK_BUDGET)
        .map(Response::new)
        .map_err(|e| format!("{}: {e}", path_text(&path)))
}

// Saving to a file from a plan of parts (userfile.rs, docs/adr/0067): the
// page sends the bytes it made, the program copies each asset from the
// store, checks the file, and only then puts it in place of the user's.

#[tauri::command]
async fn save_begin(path: String, shared: State<'_, Shared>) -> Result<u64, String> {
    let path = shared.granted(&path)?;
    shared.saves.begin(&path)
}

/// Bytes of the file (header `x-save`: the save's number; the bytes as the body).
#[tauri::command]
async fn save_bytes(request: Request<'_>, shared: State<'_, Shared>) -> Result<(), String> {
    let number = header(&request, "x-save")?
        .parse::<u64>()
        .map_err(|e| e.to_string())?;
    shared.saves.bytes(number, &body(&request)?)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn save_asset(
    save: u64,
    key: String,
    id: String,
    size: u64,
    crc32: u32,
    start: u64,
    end: u64,
    shared: State<'_, Shared>,
) -> Result<(), String> {
    shared
        .saves
        .asset(save, &shared.store, &key, &id, size, crc32, start, end)
}

#[derive(Serialize)]
struct Checking {
    done: u64,
    total: u64,
}

#[tauri::command]
async fn save_check(save: u64, shared: State<'_, Shared>) -> Result<Checking, String> {
    let (done, total) = shared.saves.check(save, userfile::CHECK_BUDGET)?;
    Ok(Checking { done, total })
}

#[tauri::command]
async fn save_finish(save: u64, shared: State<'_, Shared>) -> Result<(), String> {
    shared.saves.finish(save)
}

#[tauri::command]
async fn save_abort(save: u64, shared: State<'_, Shared>) -> Result<(), String> {
    shared.saves.abort(save);
    Ok(())
}

#[derive(Serialize)]
struct Stamp {
    /// Milliseconds since 1970.
    modified: f64,
    size: u64,
}

#[tauri::command]
async fn file_stat(path: String, shared: State<'_, Shared>) -> Result<Stamp, String> {
    let path = shared.granted(&path)?;
    let meta = std::fs::metadata(&path).map_err(|e| format!("{}: {e}", path_text(&path)))?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0);
    Ok(Stamp {
        modified,
        size: meta.len(),
    })
}

/// The files given at the start or by later starts, once each.
#[tauri::command]
fn take_files(shared: State<'_, Shared>) -> Vec<String> {
    shared
        .pending
        .lock()
        .map(|mut p| std::mem::take(&mut *p))
        .unwrap_or_default()
}

// --- The window ---------------------------------------------------------------
//
// The commands that ask the window for something are `async`: they run off
// the main thread, and the window is asked through the event loop. A command
// without it runs on the main thread inside the web view's own callback, and
// on Windows a window operation there re-enters WebView2 (its threading
// model warns against that; Tauri says the same of making windows).

#[tauri::command(async)]
fn set_fullscreen(
    on: bool,
    window: tauri::WebviewWindow,
    shared: State<'_, Shared>,
) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())?;
    if !on {
        go_home(&window, &shared);
    }
    Ok(())
}

#[tauri::command(async)]
fn is_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    window.is_fullscreen().map_err(|e| e.to_string())
}

// --- Recent files, the title, closing (docs/adr/0039-desktop-integration.md) -------

fn now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// The recent files, newest first; each may be opened again without a new choice.
#[tauri::command]
fn recent_list(shared: State<'_, Shared>) -> Vec<remembered::RecentFile> {
    let list = shared.remembered.recent();
    for file in &list {
        shared.grant(Path::new(&file.path));
    }
    list
}

/// Notes a file the user chose as opened or saved now.
#[tauri::command]
fn recent_add(path: String, shared: State<'_, Shared>) -> Result<(), String> {
    let path = shared.granted(&path)?;
    shared.remembered.add_recent(&path, now_ms());
    Ok(())
}

#[tauri::command]
fn recent_remove(path: String, shared: State<'_, Shared>) {
    shared.remembered.remove_recent(&path);
}

#[tauri::command(async)]
fn set_title(title: String, window: tauri::WebviewWindow) -> Result<(), String> {
    window.set_title(&title).map_err(|e| e.to_string())
}

/// The system's question before closing with unsaved work: "save", "discard" or "cancel".
#[tauri::command]
async fn ask_close(
    app: AppHandle,
    title: String,
    message: String,
    save: String,
    discard: String,
    cancel: String,
) -> String {
    let answer = app
        .dialog()
        .message(message)
        .title(title)
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            save.clone(),
            discard.clone(),
            cancel.clone(),
        ))
        .blocking_show_with_result();
    match answer {
        MessageDialogResult::Custom(text) if text == save => "save",
        MessageDialogResult::Yes => "save",
        MessageDialogResult::Custom(text) if text == discard => "discard",
        MessageDialogResult::No => "discard",
        _ => "cancel",
    }
    .to_string()
}

/// The page is done with closing: the window closes.
#[tauri::command(async)]
fn close_window(window: tauri::WebviewWindow, shared: State<'_, Shared>) -> Result<(), String> {
    shared.may_close.store(true, Ordering::SeqCst);
    window.close().map_err(|e| e.to_string())
}

/// The page kept the window open (the user cancelled).
#[tauri::command]
fn keep_window(shared: State<'_, Shared>) {
    shared.close_asked.store(false, Ordering::SeqCst);
}

/// Notes the window's size and place, for the next start.
fn remember_window(window: &tauri::Window, shared: &Shared) {
    let (Ok(size), Ok(place), Ok(scale)) = (
        window.inner_size(),
        window.outer_position(),
        window.scale_factor(),
    ) else {
        return;
    };
    let maximized = window.is_maximized().unwrap_or(false);
    let previous = shared.remembered.window();
    // A maximised window keeps the size it had before.
    let place = match (maximized, previous) {
        (true, Some(before)) => remembered::WindowPlace {
            maximized: true,
            ..before
        },
        _ => remembered::WindowPlace {
            width: size.width as f64 / scale,
            height: size.height as f64 / scale,
            x: place.x as f64 / scale,
            y: place.y as f64 / scale,
            maximized,
        },
    };
    shared.remembered.set_window(place);
}

// --- The users' memory measurement (`galatsa --measure`) ---------------------------

/// True when the app was started with --measure.
#[tauri::command]
fn measure_mode() -> bool {
    std::env::args().any(|a| a == "--measure")
}

/// What the memory figure is, on this system.
#[tauri::command]
fn memory_source() -> &'static str {
    memory::SOURCE
}

/// One sample of the whole program's memory (this process and the web view's).
#[tauri::command]
async fn memory_sample(app: AppHandle) -> Result<memory::MemorySample, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let mut sampler = shared.sampler.lock().map_err(|e| e.to_string())?;
        Ok(sampler.sample())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Saves a measurement as <Documents>/Galatsa-maaling/<name>; returns where.
#[tauri::command]
fn measure_report(app: AppHandle, name: String, json: String) -> Result<String, String> {
    let safe = !name.is_empty()
        && name.len() <= 120
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    if !safe {
        return Err(format!("invalid name: {name:?}"));
    }
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?;
    let path = base.join("Galatsa-maaling").join(&name);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    store::replace_file(&path, json.as_bytes()).map_err(|e| e.to_string())?;
    Ok(path_text(&path))
}

/// A message in the system's dialog, with one button.
#[tauri::command]
async fn tell(app: AppHandle, title: String, message: String) {
    app.dialog().message(message).title(title).blocking_show();
}

// --- The audience's screen (docs/adr/0042-presenter-screen.md) -----------------

/// Where the main window was before a presentation moved it to the
/// audience's screen, and the presenter's screen (the notes open there).
#[derive(Clone, Copy)]
struct Home {
    window: PhysicalPosition<i32>,
    maximized: bool,
    screen: PhysicalPosition<i32>,
    scale: f64,
}

#[derive(Serialize)]
struct Screen {
    id: usize,
    name: String,
    width: u32,
    height: u32,
    /// The screen the audience sees: the one the presentation was moved to,
    /// or, before it is, the first screen the main window is not on.
    audience: bool,
}

fn same_screen(a: &Monitor, b: &Monitor) -> bool {
    a.name() == b.name() && a.position() == b.position()
}

/// The screen the presentation goes to: the first one the main window is not on.
fn other_screen(list: &[Monitor], current: Option<&Monitor>) -> Option<usize> {
    let current = current?;
    list.iter().position(|m| !same_screen(m, current))
}

/// The machine's screens.
#[tauri::command(async)]
fn screens(app: AppHandle, shared: State<'_, Shared>) -> Result<Vec<Screen>, String> {
    let window = app.get_webview_window("main").ok_or("no main window")?;
    let current = window.current_monitor().map_err(|e| e.to_string())?;
    let list = window.available_monitors().map_err(|e| e.to_string())?;
    let moved = shared.home.lock().map_err(|e| e.to_string())?.is_some();
    let audience = if moved {
        current
            .as_ref()
            .and_then(|c| list.iter().position(|m| same_screen(m, c)))
    } else {
        other_screen(&list, current.as_ref())
    };
    Ok(list
        .iter()
        .enumerate()
        .map(|(id, m)| Screen {
            id,
            name: m.name().cloned().unwrap_or_else(|| format!("{}", id + 1)),
            width: m.size().width,
            height: m.size().height,
            audience: audience == Some(id),
        })
        .collect())
}

/// Moves the presentation (the main window) to a screen, in full screen
/// there: the given one, or, without one, the first the window is not on
/// (T22: a presentation started with two screens goes to the other).
/// False when there is no such screen. The window goes back where it was
/// when the presentation leaves full screen.
#[tauri::command(async)]
fn present_on(
    app: AppHandle,
    shared: State<'_, Shared>,
    id: Option<usize>,
) -> Result<bool, String> {
    let window = app.get_webview_window("main").ok_or("no main window")?;
    let list = window.available_monitors().map_err(|e| e.to_string())?;
    let current = window.current_monitor().map_err(|e| e.to_string())?;
    let Some(target) = id.or_else(|| other_screen(&list, current.as_ref())) else {
        return Ok(false);
    };
    let monitor = list.get(target).ok_or("no such screen")?;
    {
        let mut home = shared.home.lock().map_err(|e| e.to_string())?;
        if home.is_none() {
            let full = window.is_fullscreen().unwrap_or(false);
            if let (Some(screen), false) = (current.as_ref(), full) {
                *home = Some(Home {
                    window: window.outer_position().map_err(|e| e.to_string())?,
                    maximized: window.is_maximized().unwrap_or(false),
                    screen: *screen.position(),
                    scale: screen.scale_factor(),
                });
            }
        }
    }
    let _ = window.set_fullscreen(false);
    let _ = window.unmaximize();
    window
        .set_position(*monitor.position())
        .map_err(|e| e.to_string())?;
    window.set_fullscreen(true).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Puts the main window back where it was before a presentation moved it.
fn go_home(window: &tauri::WebviewWindow, shared: &Shared) {
    let home = shared.home.lock().ok().and_then(|mut h| h.take());
    if let Some(home) = home {
        let _ = window.set_position(home.window);
        if home.maximized {
            let _ = window.maximize();
        }
    }
}

/// Opens an address in the system's browser (or mail program for mailto),
/// as the user asked with a click on a link in a presentation
/// (docs/adr/0057). Only http, https and mailto addresses come here, read
/// by the web view, so the address never starts with a dash. The program
/// that opens it is waited for in a thread of its own, so it leaves nothing
/// behind.
fn open_outside(url: &str) {
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = std::process::Command::new("rundll32");
        command.arg("url.dll,FileProtocolHandler");
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    command.arg(url);
    std::thread::spawn(move || {
        if let Ok(mut child) = command.spawn() {
            let _ = child.wait();
        }
    });
}

/// Where the notes' window opens: on the presenter's screen, a little in
/// from its corner, in logical pixels.
fn notes_place(app: &AppHandle) -> Option<(f64, f64)> {
    let home = app.state::<Shared>().home.lock().ok().and_then(|h| *h);
    let (screen, scale) = match home {
        Some(h) => (h.screen, h.scale),
        None => {
            let monitor = app.get_webview_window("main")?.current_monitor().ok()??;
            (*monitor.position(), monitor.scale_factor())
        }
    };
    Some((
        f64::from(screen.x) / scale + 48.0,
        f64::from(screen.y) / scale + 48.0,
    ))
}

// --- Checks run in the app (scripts/desktop-check.ts) ----------------------------

/// The check to run, from GALATSA_CHECK, or None in normal use.
#[tauri::command]
fn check_mode() -> Option<String> {
    env("GALATSA_CHECK")
}

/// The file a check saves to (GALATSA_CHECK_FILE), granted as if the user
/// had chosen it.
#[tauri::command]
fn check_file(shared: State<'_, Shared>) -> Option<String> {
    let file = env("GALATSA_CHECK").and(env("GALATSA_CHECK_FILE"))?;
    shared.grant(Path::new(&file));
    Some(file)
}

/// The labels of the app's windows (a check that the notes opened as a window).
#[tauri::command]
fn window_labels(app: AppHandle) -> Vec<String> {
    app.webview_windows().keys().cloned().collect()
}

/// The value the "keep" check puts in the page's settings (GALATSA_CHECK_VALUE).
#[tauri::command]
fn check_value() -> Option<String> {
    env("GALATSA_CHECK").and(env("GALATSA_CHECK_VALUE"))
}

/// Writes the page's settings (only where the app keeps them, `settings.rs`).
#[tauri::command]
fn settings_save(shared: State<'_, Shared>, seq: u64, text: String) -> Result<(), String> {
    match &shared.settings {
        Some(settings) => settings.write(seq, &text),
        None => Err("settings are kept by the web view".into()),
    }
}

/// Writes a check's result to GALATSA_CHECK_OUT and, when asked, ends the app.
#[tauri::command]
fn check_report(app: AppHandle, result: String, exit: bool) -> Result<(), String> {
    let out = env("GALATSA_CHECK_OUT").ok_or("GALATSA_CHECK_OUT is not set")?;
    store::replace_file(Path::new(&out), result.as_bytes()).map_err(|e| e.to_string())?;
    if exit {
        app.exit(0);
    }
    Ok(())
}

pub fn run() {
    #[cfg(windows)]
    if !webview_check::webview_present() {
        webview_check::tell_missing();
        std::process::exit(1);
    }
    let builder = tauri::Builder::default()
        // First: a second start hands its files to this one and ends.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let shared = app.state::<Shared>();
            let files = shared.give(files_in(&args, Path::new(&cwd)));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
                if !files.is_empty() {
                    let _ = window.emit("galatsa://files", files);
                }
            }
        }))
        .plugin(tauri_plugin_dialog::init());
    // The measurement's own URL scheme for media (docs/adr/0068); not in a
    // build for users.
    #[cfg(feature = "measure-play")]
    let builder = builder.register_asynchronous_uri_scheme_protocol(
        "galatsa-media",
        |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(media_scheme(&app, &request)));
        },
    );
    let mut context = tauri::generate_context!();
    maps::add_to(&mut context);
    builder
        .setup(|app| {
            let (data, portable) = data_dir(app.handle())?;
            // macOS's WebKit keeps its data in ~/Library whatever it is told,
            // so a portable copy there keeps nothing in it (settings.rs).
            let own_settings = cfg!(target_os = "macos") && portable;
            let store = store::Store::open(data.join("library"))?;
            let shared = Shared {
                store,
                granted: Mutex::new(HashSet::new()),
                pending: Mutex::new(Vec::new()),
                remembered: remembered::Remembered::new(data.clone()),
                close_asked: AtomicBool::new(false),
                may_close: AtomicBool::new(false),
                sampler: Mutex::new(memory::Sampler::new()),
                settings: own_settings.then(|| settings::Settings::new(&data)),
                home: Mutex::new(None),
                saves: userfile::Saves::new(),
                media: media_server::LazyMediaServer::new(),
                folders: media_folder::MediaFolders::new(),
            };
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            shared.give(files_in(&args, &cwd));
            app.manage(shared);
            // The web view keeps its own data (settings) with the library, so
            // a portable copy takes them along.
            let place = app.state::<Shared>().remembered.window();
            let mut builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("Galatsa")
                    .user_agent(&user_agent())
                    .min_inner_size(800.0, 500.0)
                    .data_directory(data.join("webview"));
            // The presentation's notes (window.open from the page, which
            // draws into it): a window of the system's, related to the
            // page's web view, so the page can draw into it. A link the user
            // clicked in a presentation (an http, https or mailto address,
            // docs/adr/0057) opens in the system's browser or mail program,
            // not in the app. Nothing else may open a window.
            let app_handle = app.handle().clone();
            builder = builder.on_new_window(move |url, features| {
                if matches!(url.scheme(), "http" | "https" | "mailto") {
                    open_outside(url.as_str());
                    return tauri::webview::NewWindowResponse::Deny;
                }
                if url.as_str() != "about:blank" {
                    return tauri::webview::NewWindowResponse::Deny;
                }
                let label = format!("notes-{}", NOTES_WINDOWS.fetch_add(1, Ordering::Relaxed));
                let mut notes =
                    WebviewWindowBuilder::new(&app_handle, label, WebviewUrl::External(url))
                        .window_features(features)
                        .title("Galatsa")
                        .inner_size(560.0, 680.0)
                        // The page names the window (the notes' title).
                        .on_document_title_changed(|window, title| {
                            let _ = window.set_title(&title);
                        });
                if let Some((x, y)) = notes_place(&app_handle) {
                    notes = notes.position(x, y);
                }
                match notes.build() {
                    Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                    Err(_) => tauri::webview::NewWindowResponse::Deny,
                }
            });
            if let Some(settings) = &app.state::<Shared>().settings {
                builder = builder
                    .incognito(true)
                    .initialization_script(settings.script());
            }
            builder = match place {
                Some(p) => builder
                    .inner_size(p.width, p.height)
                    .position(p.x, p.y)
                    .maximized(p.maximized),
                None => builder.inner_size(1280.0, 800.0).center(),
            };
            builder.build()?;
            Ok(())
        })
        // Closing goes through the page: it stores the last changes and asks
        // about unsaved work. A second request while it asks closes anyway
        // (a page that does not answer must not keep the window open).
        .on_window_event(|window, event| {
            // The notes' windows close as the page closes them.
            if window.label() != "main" {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let shared = window.state::<Shared>();
                remember_window(window, &shared);
                if shared.may_close.load(Ordering::SeqCst) {
                    return;
                }
                if shared.close_asked.swap(true, Ordering::SeqCst) {
                    return;
                }
                api.prevent_close();
                let _ = window.emit("galatsa://close-requested", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            store_read,
            store_list,
            store_write,
            store_create,
            store_remove,
            store_size,
            store_read_range,
            store_begin,
            store_append,
            store_commit,
            store_abort,
            store_copy_from_file,
            store_commit_checked,
            store_copy_key,
            media_url,
            media_release,
            media_measure_urls,
            media_engine,
            media_folder_beside,
            media_folder_pick,
            media_folder_list,
            media_folder_read_range,
            media_folder_url,
            media_folder_digest_begin,
            media_folder_digest_step,
            media_folder_digest_finish,
            media_folder_digest_abort,
            media_folder_add_begin,
            media_folder_add_bytes,
            media_folder_add_from_store,
            media_folder_add_from_folder,
            media_folder_add_commit,
            media_folder_add_abort,
            media_folder_set_aside,
            media_folder_tidy,
            store_copy_from_media,
            library_folder,
            pick_open,
            pick_save,
            file_read,
            file_write,
            file_stat,
            file_read_range,
            save_begin,
            save_bytes,
            save_asset,
            save_check,
            save_finish,
            save_abort,
            take_files,
            set_fullscreen,
            is_fullscreen,
            check_mode,
            check_file,
            check_report,
            settings_save,
            check_value,
            recent_list,
            recent_add,
            recent_remove,
            set_title,
            ask_close,
            close_window,
            keep_window,
            measure_mode,
            memory_source,
            memory_sample,
            measure_report,
            tell,
            screens,
            present_on,
            window_labels,
        ])
        .build(context)
        .expect("error while building the Galatsa app")
        .run(|app, event| {
            // macOS gives files opened from the Finder (a double click) as events.
            #[cfg(target_os = "macos")]
            if let RunEvent::Opened { urls } = &event {
                let files: Vec<PathBuf> =
                    urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
                let shared = app.state::<Shared>();
                let given = shared.give(files);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.emit("galatsa://files", given);
                }
            }
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_on_a_command_line() {
        let args: Vec<String> = ["galatsa", "--flag", "talk.galatsa", "/abs/b.galatsa"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let files = files_in(&args, Path::new("/home/u"));
        assert_eq!(
            files,
            vec![
                PathBuf::from("/home/u/talk.galatsa"),
                PathBuf::from("/abs/b.galatsa")
            ]
        );
    }

    #[test]
    fn only_assets_are_played() {
        let id = format!("sha256-{}", "0a".repeat(32));
        assert!(is_asset_key(&format!("doc/s1/a/{id}")));
        for key in [
            "doc/s1/info".to_string(),
            format!("doc/s1/p/{id}"),
            format!("doc/s1/a/{id}/x"),
            format!("doc/../a/{id}"),
            format!("doc/s1/a/sha256-{}", "0A".repeat(32)),
            format!("doc/s1/a/sha256-{}", "0a".repeat(31)),
            "settings".to_string(),
        ] {
            assert!(!is_asset_key(&key), "{key}");
        }
    }

    #[test]
    fn bytes_over_either_channel() {
        assert_eq!(
            bytes_of_json(&serde_json::json!([0, 7, 255])).unwrap(),
            vec![0, 7, 255]
        );
        assert!(bytes_of_json(&serde_json::json!([256])).is_err());
        assert!(bytes_of_json(&serde_json::json!({"a": 1})).is_err());
    }

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("doc%2Fa").unwrap(), "doc/a");
        assert_eq!(percent_decode("%C3%A6%20x").unwrap(), "æ x");
        assert!(percent_decode("%G1").is_err());
    }
}
