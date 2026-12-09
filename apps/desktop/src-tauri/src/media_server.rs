// SPDX-License-Identifier: GPL-3.0-or-later

//! Videos and sounds played straight from the disk
//! (docs/adr/0068-playing-from-the-disk.md): a small HTTP server on the
//! machine's own address, from which the web view's player reads an asset's
//! file in the store a range at a time, so the file is never read into the
//! page's memory.
//!
//! What keeps it safe:
//!
//! 1. It listens on 127.0.0.1 only, on a port the system chooses, and starts
//!    the first time something is to be played.
//! 2. It serves only what the program registered: each registration gets a
//!    random key of 128 bits, new at each start, and its address is that
//!    key. The address never names a path or a store key. A key that is not
//!    registered gets 404 with no body; keys are compared in constant time.
//! 3. Only GET and HEAD, without a body. The `Host` header must be
//!    `127.0.0.1:<port>` (a page elsewhere that points a name of its own at
//!    127.0.0.1 is turned away). `Access-Control-Allow-Origin` names the
//!    app's own origin, never `*`.
//! 4. The page's content security policy allows `http://127.0.0.1:*` for
//!    media only (tauri.conf.json).
//! 5. Plain `std::net`: one thread per connection, a few at a time, with
//!    time limits and a limit on a request's size.
//!
//! A file removed while it plays: a request already reading it goes on from
//! the open file (Unix; on Windows the store's files are opened with
//! sharing for deletion, as Rust's standard library does by default), a
//! later one gets 404, and the player reports the file as missing.

use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// The length of a key in bytes (128 bits).
const KEY_BYTES: usize = 16;
/// The most bytes of a request's line and headers (more is not a player's).
const MAX_HEAD: usize = 8 * 1024;
/// The most connections served at once; more are closed at once. A player
/// opens one or two per file; a presentation plays a few at a time.
const MAX_CONNECTIONS: usize = 32;
/// How long a connection may wait for a request, or for the player to take
/// the bytes, before it is closed.
const IDLE: Duration = Duration::from_secs(60);
/// How many bytes are read from the file and sent at a time.
const SEND_BUFFER: usize = 256 * 1024;

/// What a key gives: an asset's file in the store, with its media type.
#[derive(Clone)]
struct Entry {
    key: [u8; KEY_BYTES],
    path: PathBuf,
    media_type: String,
    /// How many times it was registered and not released.
    uses: usize,
}

struct Inner {
    port: u16,
    /// The value of `Access-Control-Allow-Origin`: the app's page's origin.
    origin: String,
    entries: Mutex<Vec<Entry>>,
    connections: AtomicUsize,
}

/// The server, once started.
pub struct MediaServer {
    inner: Arc<Inner>,
}

/// The server, started when first asked for (rule 1).
pub struct LazyMediaServer {
    server: Mutex<Option<MediaServer>>,
}

impl LazyMediaServer {
    pub fn new() -> LazyMediaServer {
        LazyMediaServer {
            server: Mutex::new(None),
        }
    }

    /// Registers `path` (see `MediaServer::register`), starting the server
    /// first if it is not running; `origin` is the app's page's origin.
    pub fn register(
        &self,
        origin: impl FnOnce() -> String,
        path: PathBuf,
        media_type: &str,
    ) -> Result<String, String> {
        let mut server = self.server.lock().unwrap_or_else(|e| e.into_inner());
        if server.is_none() {
            *server =
                Some(MediaServer::start(&origin()).map_err(|e| format!("media server: {e}"))?);
        }
        server
            .as_ref()
            .map(|s| s.register(path, media_type))
            .unwrap_or_else(|| Err("media server".into()))
    }

    /// Releases an address `register` gave.
    pub fn release(&self, url: &str) {
        let server = self.server.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(server) = server.as_ref() {
            server.release(url);
        }
    }

    /// The file and media type an address's path (`/<key>`) names, if it is
    /// registered (the measurement's own URL scheme, docs/adr/0068).
    #[cfg(feature = "measure-play")]
    pub fn find(&self, path: &str) -> Option<(PathBuf, String)> {
        let server = self.server.lock().unwrap_or_else(|e| e.into_inner());
        let key = key_of_path(path)?;
        let entry = server.as_ref()?.inner.find(&key)?;
        Some((entry.path, entry.media_type))
    }

    /// The origin the server names (`Access-Control-Allow-Origin`).
    #[cfg(feature = "measure-play")]
    pub fn origin(&self) -> Option<String> {
        let server = self.server.lock().unwrap_or_else(|e| e.into_inner());
        server.as_ref().map(|s| s.inner.origin.clone())
    }
}

impl Default for LazyMediaServer {
    fn default() -> Self {
        LazyMediaServer::new()
    }
}

/// A media type as the program's own media types are written: `video/` or
/// `audio/` and a subtype of letters, digits and `.+-`. Nothing else may
/// reach a header.
pub fn check_media_type(media_type: &str) -> Result<(), String> {
    let ok = match media_type.split_once('/') {
        Some((kind, sub)) => {
            matches!(kind, "video" | "audio")
                && !sub.is_empty()
                && sub.len() <= 64
                && sub.bytes().all(|b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'+' | b'-')
                })
        }
        None => false,
    };
    if ok {
        Ok(())
    } else {
        Err(format!("not a media type for playing: {media_type:?}"))
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The key in an address's path (`/` and 32 lowercase hex digits), or None.
/// The work done depends only on the path's length, not on its digits.
fn key_of_path(path: &str) -> Option<[u8; KEY_BYTES]> {
    let digits = path.strip_prefix('/')?.as_bytes();
    if digits.len() != KEY_BYTES * 2 {
        return None;
    }
    let mut key = [0u8; KEY_BYTES];
    let mut bad = 0u8;
    for (i, pair) in digits.chunks(2).enumerate() {
        let mut byte = 0u8;
        for &d in pair {
            let (value, invalid) = match d {
                b'0'..=b'9' => (d - b'0', 0),
                b'a'..=b'f' => (d - b'a' + 10, 0),
                _ => (0, 1),
            };
            bad |= invalid;
            byte = (byte << 4) | value;
        }
        key[i] = byte;
    }
    (bad == 0).then_some(key)
}

/// True if the two keys are equal, in time that does not depend on where
/// they differ.
fn same_key(a: &[u8; KEY_BYTES], b: &[u8; KEY_BYTES]) -> bool {
    let mut diff = 0u8;
    for i in 0..KEY_BYTES {
        diff |= a[i] ^ b[i];
    }
    // Kept from the optimiser, so the comparison is not cut short.
    std::hint::black_box(diff) == 0
}

impl MediaServer {
    /// Binds 127.0.0.1 on a port the system chooses and serves in a thread
    /// of its own.
    pub fn start(origin: &str) -> io::Result<MediaServer> {
        let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))?;
        let port = listener.local_addr()?.port();
        let inner = Arc::new(Inner {
            port,
            origin: origin.to_string(),
            entries: Mutex::new(Vec::new()),
            connections: AtomicUsize::new(0),
        });
        let serving = inner.clone();
        std::thread::Builder::new()
            .name("media-server".into())
            .spawn(move || {
                for stream in listener.incoming() {
                    let Ok(stream) = stream else { continue };
                    let inner = serving.clone();
                    if inner.connections.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                        inner.connections.fetch_sub(1, Ordering::SeqCst);
                        drop(stream);
                        continue;
                    }
                    let spawned = std::thread::Builder::new()
                        .name("media-connection".into())
                        .spawn({
                            let inner = inner.clone();
                            move || {
                                let _ = serve_connection(&inner, stream);
                                inner.connections.fetch_sub(1, Ordering::SeqCst);
                            }
                        });
                    if spawned.is_err() {
                        inner.connections.fetch_sub(1, Ordering::SeqCst);
                    }
                }
            })?;
        Ok(MediaServer { inner })
    }

    #[cfg(test)]
    pub fn port(&self) -> u16 {
        self.inner.port
    }

    /// The address of the file at `path`, played as `media_type`: the same
    /// address while it is registered, a new random key after it was
    /// released.
    pub fn register(&self, path: PathBuf, media_type: &str) -> Result<String, String> {
        check_media_type(media_type)?;
        let mut entries = self.inner.entries.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = entries
            .iter_mut()
            .find(|e| e.path == path && e.media_type == media_type)
        {
            entry.uses += 1;
            return Ok(self.url(&entry.key));
        }
        let mut key = [0u8; KEY_BYTES];
        getrandom::fill(&mut key).map_err(|e| format!("media server: no random key: {e}"))?;
        entries.push(Entry {
            key,
            path,
            media_type: media_type.to_string(),
            uses: 1,
        });
        Ok(self.url(&key))
    }

    /// Releases one registration of the address; when none is left, the
    /// key gives 404 from then on.
    pub fn release(&self, url: &str) {
        let Some(path) = url.strip_prefix(&format!("http://127.0.0.1:{}", self.inner.port)) else {
            return;
        };
        let Some(key) = key_of_path(path) else { return };
        let mut entries = self.inner.entries.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(at) = entries.iter().position(|e| same_key(&e.key, &key)) {
            entries[at].uses -= 1;
            if entries[at].uses == 0 {
                entries.swap_remove(at);
            }
        }
    }

    fn url(&self, key: &[u8; KEY_BYTES]) -> String {
        format!("http://127.0.0.1:{}/{}", self.inner.port, hex(key))
    }
}

impl Inner {
    /// The entry whose key is `key`: every entry is compared, in constant
    /// time, whether or not one matched earlier.
    fn find(&self, key: &[u8; KEY_BYTES]) -> Option<Entry> {
        let entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let mut found = None;
        for entry in entries.iter() {
            if same_key(&entry.key, key) {
                found = Some(entry.clone());
            }
        }
        found
    }
}

/// A request's line and the headers the server looks at.
struct Request {
    method: String,
    target: String,
    hosts: Vec<String>,
    range: Option<String>,
    close: bool,
    /// A body announced (Content-Length other than 0, or Transfer-Encoding).
    body: bool,
}

/// Reads one request's head; None at the end of the connection.
fn read_request(reader: &mut BufReader<TcpStream>) -> io::Result<Option<Request>> {
    let mut lines: Vec<String> = Vec::new();
    let mut total = 0usize;
    loop {
        let mut line = Vec::new();
        let limit = (MAX_HEAD - total) as u64 + 1;
        let got = reader.by_ref().take(limit).read_until(b'\n', &mut line)?;
        if got == 0 {
            if lines.is_empty() && total == 0 {
                return Ok(None);
            }
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "head cut short",
            ));
        }
        total += got;
        if total > MAX_HEAD || !line.ends_with(b"\n") {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "head too long"));
        }
        let text = String::from_utf8(line)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "not text"))?;
        let text = text.trim_end_matches(['\r', '\n']).to_string();
        if text.is_empty() {
            if lines.is_empty() {
                // Blank lines before a request are allowed (RFC 9112, 2.2).
                continue;
            }
            break;
        }
        lines.push(text);
    }
    let mut parts = lines[0].split(' ');
    let (Some(method), Some(target), Some(version), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "request line"));
    };
    let http10 = match version {
        "HTTP/1.1" => false,
        "HTTP/1.0" => true,
        _ => return Err(io::Error::new(io::ErrorKind::InvalidData, "version")),
    };
    let mut request = Request {
        method: method.to_string(),
        target: target.to_string(),
        hosts: Vec::new(),
        range: None,
        close: http10,
        body: false,
    };
    for line in &lines[1..] {
        let Some((name, value)) = line.split_once(':') else {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "header"));
        };
        if name.is_empty() || name.ends_with([' ', '\t']) {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "header name"));
        }
        let value = value.trim_matches([' ', '\t']);
        match name.to_ascii_lowercase().as_str() {
            "host" => request.hosts.push(value.to_string()),
            "range" => {
                // Two Range headers: neither is used.
                request.range = if request.range.is_some() {
                    Some(String::new())
                } else {
                    Some(value.to_string())
                };
            }
            "connection" => {
                for token in value.split(',') {
                    match token.trim().to_ascii_lowercase().as_str() {
                        "close" => request.close = true,
                        "keep-alive" if http10 => request.close = false,
                        _ => {}
                    }
                }
            }
            "content-length" => {
                if value != "0" {
                    request.body = true;
                }
            }
            "transfer-encoding" => request.body = true,
            _ => {}
        }
    }
    Ok(Some(request))
}

/// What a Range header asks for, of a file of `size` bytes.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Wanted {
    /// The whole file (no Range, or one the server ignores, as RFC 9110
    /// 14.2 allows: not bytes, several ranges, or not well formed).
    Whole,
    /// Bytes `start` to `end`, both included.
    Part(u64, u64),
    /// Nothing of the file can be given (416).
    Unsatisfiable,
}

pub(crate) fn wanted(range: Option<&str>, size: u64) -> Wanted {
    let Some(range) = range else {
        return Wanted::Whole;
    };
    let Some(spec) = range.strip_prefix("bytes=") else {
        return Wanted::Whole;
    };
    let spec = spec.trim();
    if spec.contains(',') {
        return Wanted::Whole;
    }
    let Some((first, last)) = spec.split_once('-') else {
        return Wanted::Whole;
    };
    let digits = |s: &str| !s.is_empty() && s.len() <= 19 && s.bytes().all(|b| b.is_ascii_digit());
    match (first, last) {
        ("", suffix) if digits(suffix) => {
            let n: u64 = suffix.parse().unwrap_or(0);
            if n == 0 || size == 0 {
                Wanted::Unsatisfiable
            } else {
                Wanted::Part(size - n.min(size), size - 1)
            }
        }
        (first, last) if digits(first) && (last.is_empty() || digits(last)) => {
            let start: u64 = first.parse().unwrap_or(u64::MAX);
            let end: u64 = if last.is_empty() {
                u64::MAX
            } else {
                last.parse().unwrap_or(u64::MAX)
            };
            if end < start {
                Wanted::Whole
            } else if start >= size {
                Wanted::Unsatisfiable
            } else {
                Wanted::Part(start, end.min(size - 1))
            }
        }
        _ => Wanted::Whole,
    }
}

/// Writes a response with no body and says the connection is to be closed.
fn refuse(stream: &mut TcpStream, status: &str, extra: &str) -> io::Result<bool> {
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Length: 0\r\nCache-Control: no-store\r\n{extra}Connection: close\r\n\r\n"
    )?;
    stream.flush()?;
    Ok(false)
}

/// Serves requests on one connection until it is closed or a request is
/// refused.
fn serve_connection(inner: &Inner, stream: TcpStream) -> io::Result<()> {
    stream.set_read_timeout(Some(IDLE))?;
    stream.set_write_timeout(Some(IDLE))?;
    let _ = stream.set_nodelay(true);
    let mut writer = stream.try_clone()?;
    let mut reader = BufReader::new(stream);
    loop {
        let request = match read_request(&mut reader) {
            Ok(Some(request)) => request,
            Ok(None) => return Ok(()),
            Err(_) => {
                let _ = refuse(&mut writer, "400 Bad Request", "");
                return Ok(());
            }
        };
        if !respond(inner, &mut writer, &request)? || request.close {
            return Ok(());
        }
    }
}

/// Answers one request; false when the connection is to be closed.
fn respond(inner: &Inner, stream: &mut TcpStream, request: &Request) -> io::Result<bool> {
    let host = format!("127.0.0.1:{}", inner.port);
    if request.hosts.len() != 1 || request.hosts[0] != host {
        return refuse(stream, "400 Bad Request", "");
    }
    if request.body {
        return refuse(stream, "400 Bad Request", "");
    }
    let head = match request.method.as_str() {
        "GET" => false,
        "HEAD" => true,
        _ => return refuse(stream, "405 Method Not Allowed", "Allow: GET, HEAD\r\n"),
    };
    let Some(entry) = key_of_path(&request.target).and_then(|key| inner.find(&key)) else {
        return not_found(stream, request);
    };
    // Opened for each request: a file removed since gives 404, one removed
    // while it is read goes on from the open file.
    let Ok(mut file) = File::open(&entry.path) else {
        return not_found(stream, request);
    };
    let size = file.metadata()?.len();
    let common = format!(
        "Content-Type: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n",
        entry.media_type, inner.origin
    );
    let keep = if request.close {
        "Connection: close\r\n"
    } else {
        ""
    };
    let (start, end) = match wanted(request.range.as_deref().filter(|r| !r.is_empty()), size) {
        Wanted::Whole => {
            write!(
                stream,
                "HTTP/1.1 200 OK\r\n{common}Content-Length: {size}\r\n{keep}\r\n"
            )?;
            (0, size)
        }
        Wanted::Part(start, last) => {
            write!(
                stream,
                "HTTP/1.1 206 Partial Content\r\n{common}Content-Range: bytes {start}-{last}/{size}\r\nContent-Length: {}\r\n{keep}\r\n",
                last - start + 1
            )?;
            (start, last + 1)
        }
        Wanted::Unsatisfiable => {
            write!(
                stream,
                "HTTP/1.1 416 Range Not Satisfiable\r\n{common}Content-Range: bytes */{size}\r\nContent-Length: 0\r\n{keep}\r\n"
            )?;
            stream.flush()?;
            return Ok(true);
        }
    };
    if head {
        stream.flush()?;
        return Ok(true);
    }
    send(&mut file, start, end, stream)?;
    Ok(true)
}

/// 404 with no body and nothing that says why.
fn not_found(stream: &mut TcpStream, request: &Request) -> io::Result<bool> {
    let keep = if request.close {
        "Connection: close\r\n"
    } else {
        ""
    };
    write!(
        stream,
        "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nCache-Control: no-store\r\n{keep}\r\n"
    )?;
    stream.flush()?;
    Ok(true)
}

/// Sends bytes `start` up to `end` of the file. A file that ends early
/// (it changed) is an error: the connection closes, since the length sent
/// can no longer be kept.
fn send(file: &mut File, start: u64, end: u64, stream: &mut TcpStream) -> io::Result<()> {
    file.seek(SeekFrom::Start(start))?;
    let mut buffer = vec![0u8; SEND_BUFFER];
    let mut left = end - start;
    while left > 0 {
        let want = left.min(SEND_BUFFER as u64) as usize;
        let got = file.read(&mut buffer[..want])?;
        if got == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "the file ended early",
            ));
        }
        stream.write_all(&buffer[..got])?;
        left -= got as u64;
    }
    stream.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::time::Instant;

    const ORIGIN: &str = "tauri://localhost";

    fn temp_dir(name: &str) -> PathBuf {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "galatsa-media-{name}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn file_of(dir: &std::path::Path, bytes: &[u8]) -> PathBuf {
        let path = dir.join("asset.k");
        std::fs::write(&path, bytes).unwrap();
        path
    }

    /// Sends `raw` on a new connection and reads until the server closes it
    /// or `timeout` passes.
    fn exchange(port: u16, raw: &[u8]) -> Vec<u8> {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream.write_all(raw).unwrap();
        let mut out = Vec::new();
        let _ = stream.read_to_end(&mut out);
        out
    }

    fn get(port: u16, path: &str, extra: &str) -> Vec<u8> {
        exchange(
            port,
            format!(
                "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{extra}Connection: close\r\n\r\n"
            )
            .as_bytes(),
        )
    }

    fn split(response: &[u8]) -> (String, Vec<u8>) {
        let at = response
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .expect("a head");
        (
            String::from_utf8(response[..at].to_vec()).unwrap(),
            response[at + 4..].to_vec(),
        )
    }

    fn path_of(url: &str) -> String {
        url.splitn(4, '/').nth(3).map(|p| format!("/{p}")).unwrap()
    }

    fn served(content: &[u8]) -> (MediaServer, String, PathBuf) {
        let dir = temp_dir("served");
        let path = file_of(&dir, content);
        let server = MediaServer::start(ORIGIN).unwrap();
        let url = server.register(path.clone(), "video/mp4").unwrap();
        (server, url, path)
    }

    fn content(n: usize) -> Vec<u8> {
        (0..n).map(|i| (i * 7 % 251) as u8).collect()
    }

    #[test]
    fn listens_on_the_loopback_address_with_a_port_of_the_systems() {
        let server = MediaServer::start(ORIGIN).unwrap();
        assert_ne!(server.port(), 0);
        let other = MediaServer::start(ORIGIN).unwrap();
        assert_ne!(server.port(), other.port());
        let url = server
            .register(temp_dir("addr").join("x.k"), "video/webm")
            .unwrap();
        assert!(url.starts_with(&format!("http://127.0.0.1:{}/", server.port())));
    }

    #[test]
    fn starts_only_when_first_asked() {
        let lazy = LazyMediaServer::new();
        assert!(lazy.server.lock().unwrap().is_none());
        lazy.release("http://127.0.0.1:1/00000000000000000000000000000000");
        assert!(lazy.server.lock().unwrap().is_none());
        let dir = temp_dir("lazy");
        let url = lazy
            .register(|| ORIGIN.into(), file_of(&dir, b"abc"), "audio/mpeg")
            .unwrap();
        assert!(lazy.server.lock().unwrap().is_some());
        assert!(url.starts_with("http://127.0.0.1:"));
    }

    #[test]
    fn keys_are_128_random_bits_and_new_after_release() {
        let dir = temp_dir("keys");
        let server = MediaServer::start(ORIGIN).unwrap();
        let a = file_of(&dir, b"a");
        let url = server.register(a.clone(), "video/mp4").unwrap();
        let key = path_of(&url);
        assert_eq!(key.len(), 1 + 32);
        assert!(key[1..].bytes().all(|b| b.is_ascii_hexdigit()));
        // The same registration while it is held.
        assert_eq!(server.register(a.clone(), "video/mp4").unwrap(), url);
        server.release(&url);
        assert_eq!(server.register(a.clone(), "video/mp4").unwrap(), url);
        server.release(&url);
        server.release(&url);
        let again = server.register(a, "video/mp4").unwrap();
        assert_ne!(again, url);
        // Other servers (another start) have other keys.
        let other = MediaServer::start(ORIGIN).unwrap();
        let theirs = other.register(dir.join("asset.k"), "video/mp4").unwrap();
        assert_ne!(path_of(&theirs), path_of(&again));
    }

    #[test]
    fn serves_a_registered_file_whole_with_its_type_and_the_apps_origin() {
        let bytes = content(1000);
        let (server, url, _) = served(&bytes);
        let (head, body) = split(&get(server.port(), &path_of(&url), ""));
        assert!(head.starts_with("HTTP/1.1 200 OK"), "{head}");
        assert!(head.contains("Content-Type: video/mp4"));
        assert!(head.contains("Content-Length: 1000"));
        assert!(head.contains("Accept-Ranges: bytes"));
        assert!(head.contains("Access-Control-Allow-Origin: tauri://localhost"));
        assert!(!head.contains("Access-Control-Allow-Origin: *"));
        assert_eq!(body, bytes);
    }

    #[test]
    fn a_wrong_key_gives_404_with_nothing_said() {
        let (server, url, _) = served(b"secret");
        let port = server.port();
        let right = path_of(&url);
        let mut wrong = right.clone().into_bytes();
        let last = wrong.len() - 1;
        wrong[last] = if wrong[last] == b'0' { b'1' } else { b'0' };
        let wrong = String::from_utf8(wrong).unwrap();
        let unknown = "/0123456789abcdef0123456789abcdef".to_string();
        for path in [
            wrong.clone(),
            unknown,
            right.to_uppercase(),
            format!("{right}/"),
            format!("{right}?x"),
            right[..right.len() - 1].to_string(),
            "/".into(),
            "/../asset.k".into(),
            "/asset.k".into(),
            "*".into(),
            format!("http://127.0.0.1:{port}{right}"),
        ] {
            let (head, body) = split(&get(port, &path, ""));
            assert!(head.starts_with("HTTP/1.1 404 Not Found"), "{path}: {head}");
            assert!(!head.contains("Content-Type"), "{path}");
            assert!(body.is_empty(), "{path}");
        }
        // And the right one still works.
        let (head, body) = split(&get(port, &right, ""));
        assert!(head.starts_with("HTTP/1.1 200"));
        assert_eq!(body, b"secret");
    }

    #[test]
    fn a_released_key_gives_404() {
        let (server, url, _) = served(b"gone soon");
        server.release(&url);
        let (head, _) = split(&get(server.port(), &path_of(&url), ""));
        assert!(head.starts_with("HTTP/1.1 404"), "{head}");
    }

    #[test]
    fn keys_compare_in_constant_time() {
        // Equality is the OR of all byte differences: no early exit.
        let a = [7u8; KEY_BYTES];
        let mut b = a;
        assert!(same_key(&a, &b));
        b[0] ^= 1;
        assert!(!same_key(&a, &b));
        b = a;
        b[KEY_BYTES - 1] ^= 0x80;
        assert!(!same_key(&a, &b));
        // Parsing does the same work whatever the digits.
        assert_eq!(key_of_path("/0123456789abcdef0123456789abcdeg"), None);
        assert_eq!(key_of_path("/g123456789abcdef0123456789abcdef"), None);
        assert!(key_of_path("/0123456789abcdef0123456789abcdef").is_some());
    }

    #[test]
    fn the_host_must_be_the_servers_own_address() {
        let (server, url, _) = served(b"abc");
        let port = server.port();
        let path = path_of(&url);
        for host in [
            format!("Host: localhost:{port}\r\n"),
            format!("Host: evil.example:{port}\r\n"),
            "Host: 127.0.0.1\r\n".into(),
            format!("Host: 127.0.0.1:{}\r\n", port.wrapping_add(1)),
            format!("Host: 127.0.0.1:{port}\r\nHost: 127.0.0.1:{port}\r\n"),
            String::new(),
        ] {
            let raw = format!("GET {path} HTTP/1.1\r\n{host}Connection: close\r\n\r\n");
            let (head, body) = split(&exchange(port, raw.as_bytes()));
            assert!(head.starts_with("HTTP/1.1 400"), "{host:?}: {head}");
            assert!(body.is_empty());
        }
    }

    #[test]
    fn only_get_and_head() {
        let (server, url, _) = served(b"abcdef");
        let port = server.port();
        let path = path_of(&url);
        for method in [
            "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "TRACE", "CONNECT", "get",
        ] {
            let raw = format!(
                "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            let (head, body) = split(&exchange(port, raw.as_bytes()));
            assert!(head.starts_with("HTTP/1.1 405"), "{method}: {head}");
            assert!(head.contains("Allow: GET, HEAD"));
            assert!(body.is_empty());
        }
        // HEAD: the head of GET, no body.
        let raw =
            format!("HEAD {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
        let (head, body) = split(&exchange(port, raw.as_bytes()));
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        assert!(head.contains("Content-Length: 6"));
        assert!(body.is_empty());
        // A GET with a body is refused.
        let raw = format!(
            "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 3\r\n\r\nabc"
        );
        let (head, _) = split(&exchange(port, raw.as_bytes()));
        assert!(head.starts_with("HTTP/1.1 400"), "{head}");
        let raw = format!(
            "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n"
        );
        let (head, _) = split(&exchange(port, raw.as_bytes()));
        assert!(head.starts_with("HTTP/1.1 400"), "{head}");
    }

    #[test]
    fn ranges_and_their_limits() {
        let bytes = content(100);
        let (server, url, _) = served(&bytes);
        let port = server.port();
        let path = path_of(&url);
        let ask = |range: &str| split(&get(port, &path, &format!("Range: {range}\r\n")));
        let (head, body) = ask("bytes=0-0");
        assert!(head.starts_with("HTTP/1.1 206"), "{head}");
        assert!(head.contains("Content-Range: bytes 0-0/100"));
        assert_eq!(body, &bytes[0..1]);
        let (head, body) = ask("bytes=10-19");
        assert!(head.contains("Content-Range: bytes 10-19/100"));
        assert!(head.contains("Content-Length: 10"));
        assert_eq!(body, &bytes[10..20]);
        let (head, body) = ask("bytes=90-");
        assert!(head.contains("Content-Range: bytes 90-99/100"));
        assert_eq!(body, &bytes[90..]);
        let (head, body) = ask("bytes=95-1000");
        assert!(head.contains("Content-Range: bytes 95-99/100"));
        assert_eq!(body, &bytes[95..]);
        let (head, body) = ask("bytes=99-99");
        assert!(head.contains("Content-Range: bytes 99-99/100"));
        assert_eq!(body, &bytes[99..]);
        let (head, body) = ask("bytes=-10");
        assert!(head.contains("Content-Range: bytes 90-99/100"));
        assert_eq!(body, &bytes[90..]);
        let (head, body) = ask("bytes=-1000");
        assert!(head.contains("Content-Range: bytes 0-99/100"));
        assert_eq!(body, bytes);
        for unsatisfiable in [
            "bytes=100-",
            "bytes=100-200",
            "bytes=-0",
            "bytes=9999999999999999999-",
        ] {
            let (head, body) = ask(unsatisfiable);
            assert!(head.starts_with("HTTP/1.1 416"), "{unsatisfiable}: {head}");
            assert!(head.contains("Content-Range: bytes */100"));
            assert!(body.is_empty());
        }
        // Ignored, as RFC 9110 allows: the whole file.
        for ignored in [
            "bytes=0-1,5-6",
            "items=0-1",
            "bytes=5-2",
            "bytes=a-b",
            "bytes=-",
            "bytes=1-2-3",
            "bytes=99999999999999999999-",
        ] {
            let (head, body) = ask(ignored);
            assert!(head.starts_with("HTTP/1.1 200"), "{ignored}: {head}");
            assert_eq!(body, bytes, "{ignored}");
        }
        assert_eq!(wanted(Some("bytes=0-"), 0), Wanted::Unsatisfiable);
        assert_eq!(wanted(None, 0), Wanted::Whole);
    }

    #[test]
    fn several_requests_on_one_connection() {
        let bytes = content(50);
        let (server, url, _) = served(&bytes);
        let port = server.port();
        let path = path_of(&url);
        let raw = format!(
            "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nRange: bytes=0-9\r\n\r\nGET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nRange: bytes=40-\r\nConnection: close\r\n\r\n"
        );
        let out = exchange(port, raw.as_bytes());
        let (first, rest) = split(&out);
        assert!(first.contains("Content-Range: bytes 0-9/50"));
        assert_eq!(&rest[..10], &bytes[..10]);
        let (second, body) = split(&rest[10..]);
        assert!(second.contains("Content-Range: bytes 40-49/50"));
        assert_eq!(body, &bytes[40..]);
    }

    #[test]
    fn a_long_or_broken_head_is_refused() {
        let (server, url, _) = served(b"abc");
        let port = server.port();
        let long = format!(
            "GET {} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX: {}\r\n\r\n",
            path_of(&url),
            "a".repeat(MAX_HEAD)
        );
        let (head, _) = split(&exchange(port, long.as_bytes()));
        assert!(head.starts_with("HTTP/1.1 400"), "{head}");
        for broken in [
            "GET\r\n\r\n".to_string(),
            format!(
                "GET {} HTTP/2\r\nHost: 127.0.0.1:{port}\r\n\r\n",
                path_of(&url)
            ),
            format!(
                "GET {} HTTP/1.1\r\nHost : 127.0.0.1:{port}\r\n\r\n",
                path_of(&url)
            ),
            format!("GET {} HTTP/1.1\r\nno colon\r\n\r\n", path_of(&url)),
        ] {
            let (head, _) = split(&exchange(port, broken.as_bytes()));
            assert!(head.starts_with("HTTP/1.1 400"), "{broken:?}: {head}");
        }
    }

    #[test]
    fn a_file_removed_while_it_plays() {
        let bytes = content(4 * SEND_BUFFER);
        let (server, url, path) = served(&bytes);
        let port = server.port();
        let key = path_of(&url);
        // A request reading it: the head and the first bytes, then the file
        // goes.
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        // Slow to take: a small receive buffer is not settable in std, so
        // read a little first, then remove the file.
        write!(
            stream,
            "GET {key} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let mut first = [0u8; 64];
        stream.read_exact(&mut first).unwrap();
        std::fs::remove_file(&path).unwrap();
        let mut rest = Vec::new();
        let _ = stream.read_to_end(&mut rest);
        let mut all = first.to_vec();
        all.extend(rest);
        let (head, body) = split(&all);
        assert!(head.starts_with("HTTP/1.1 200"));
        // Either the whole file (it was open) or a connection closed short;
        // never other bytes.
        assert_eq!(&bytes[..body.len()], &body[..]);
        // The next request: 404, and the server goes on.
        let (head, _) = split(&get(port, &key, ""));
        assert!(head.starts_with("HTTP/1.1 404"), "{head}");
        let dir = temp_dir("after");
        let other = server
            .register(file_of(&dir, b"next"), "audio/ogg")
            .unwrap();
        let (head, body) = split(&get(port, &path_of(&other), ""));
        assert!(head.starts_with("HTTP/1.1 200"));
        assert_eq!(body, b"next");
    }

    #[test]
    fn a_file_shortened_while_it_is_sent_closes_the_connection() {
        // More than the connection's buffers hold, so the server is still
        // sending when the file is cut.
        let bytes = content(128 * SEND_BUFFER);
        let (server, url, path) = served(&bytes);
        let port = server.port();
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        write!(
            stream,
            "GET {} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n",
            path_of(&url)
        )
        .unwrap();
        let mut first = [0u8; 64];
        stream.read_exact(&mut first).unwrap();
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(10)
            .unwrap();
        let mut rest = Vec::new();
        // Ends (closed), does not hang until the time limit.
        let began = Instant::now();
        let _ = stream.read_to_end(&mut rest);
        assert!(began.elapsed() < Duration::from_secs(4));
        let mut all = first.to_vec();
        all.extend(rest);
        let (_, body) = split(&all);
        assert!(body.len() < bytes.len());
    }

    #[test]
    fn media_types_are_checked() {
        for good in [
            "video/mp4",
            "video/webm",
            "audio/mpeg",
            "video/x-matroska",
            "audio/x-wav",
            "video/3gpp2",
        ] {
            assert!(check_media_type(good).is_ok(), "{good}");
        }
        for bad in [
            "",
            "video",
            "video/",
            "image/png",
            "text/html",
            "video/mp4\r\nX: y",
            "video/mp4; codecs=avc1",
            "VIDEO/MP4",
            "video/mp4/x",
        ] {
            assert!(check_media_type(bad).is_err(), "{bad:?}");
        }
        let server = MediaServer::start(ORIGIN).unwrap();
        assert!(server.register(PathBuf::from("x"), "text/html").is_err());
    }

    #[test]
    fn too_many_connections_are_closed() {
        let (server, url, _) = served(b"abc");
        let port = server.port();
        // Connections that send nothing hold their place.
        let idle: Vec<TcpStream> = (0..MAX_CONNECTIONS)
            .map(|_| TcpStream::connect(("127.0.0.1", port)).unwrap())
            .collect();
        std::thread::sleep(Duration::from_millis(200));
        let out = get(port, &path_of(&url), "");
        assert!(out.is_empty(), "{}", String::from_utf8_lossy(&out));
        drop(idle);
        // Places come back once they close.
        let began = Instant::now();
        loop {
            let out = get(port, &path_of(&url), "");
            if !out.is_empty() {
                assert!(split(&out).0.starts_with("HTTP/1.1 200"));
                break;
            }
            assert!(began.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}
