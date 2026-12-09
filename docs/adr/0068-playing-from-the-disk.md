# 0068 Playing videos and sounds straight from the disk in the app

- Status: proposed
- Date: 2026-12-09
- Code: in the desktop app: the server (`apps/desktop/src-tauri/src/media_server.rs`), the commands `media_url` and `media_release` and the measurement's own URL scheme (`lib.rs`, the feature `measure-play`), `Store::existing_path` (`store.rs`), `media-src` in `tauri.conf.json`, the backend's `playFrom` (`apps/desktop/src/platform.ts`), the checks `media` and `play` (`check.ts`, `scripts/desktop-check.ts`), the measurement's build (`measure-play.conf.json`, `measure_play` in `.github/workflows/desktop.yml`), a file with one long video (`bench/src/large-file.ts make-video`); in `packages/storage`: the backend's optional `playFrom` and `MediaAddress` (`backend.ts`), `StorageSession.playFrom` (`session.ts`); in `packages/renderer`: `MediaUrls` takes an address as well as a Blob (`media.ts`), `probeMedia` tries an address (`media-probe.ts`); in `packages/editor`: the players' source and the import's try at playing (`editor.ts`, `assets.ts`).
- Tests: `cargo test` in `media_server.rs` (one test for each rule below: the address, keys, constant time, Host, methods, ranges, a file removed or shortened while it is sent, a broken or long request, too many connections, media types) and `lib.rs` (only assets' keys); `packages/storage/src/play-from.test.ts`; `packages/renderer/src/media-urls.test.ts`; `packages/editor/src/import.test.ts` (a video tried from its address, never read); the check `media` in the app (each test video plays from the server, its colours read from the canvas) and `play` (the ways, and a long video to its end).

## Context

Part 4 of F3-09c (large files; [0065](0065-assets-as-blobs.md), [0066](0066-file-format-in-parts-and-zip64.md) and [0067](0067-saving-and-opening-in-pieces.md) are parts 1 to 3). Until now the app built a `Blob` of a video in the page's memory, a piece at a time, to play it, and again to try it when it came in (0065, "The app"): a video of 1 GB was 1 GB in the page while it played. The users want a video not to be in memory (D15) and the app to play it from the disk (D18). The plan named three ways to measure: (a) a `file://` address to the asset's file in the store; (b) a server on 127.0.0.1 that answers `Range`; (c) Tauri's own GStreamer plugin from 2.13.0, which makes `asset://` play on Linux. D19 (the users, 2026-12-09): (b) is the first choice, the same on all three systems and our own code in the packages we make; (c) is the fallback. On Linux the app's own URL scheme is known not to play: WebKitGTK's GStreamer player lets only `blob`, `data`, `file`, `http` and `https` through (`isProtocolAllowed`; [tauri#15472](https://github.com/tauri-apps/tauri/issues/15472), and the tracing in [ckourse#23](https://github.com/redaantar/ckourse/pull/23)).

The plan fixed five rules for a local server; the users were told this might be the way (the plan, F3-09c part 4). They are numbered as there and below.

## Measurements

The check `play` in the app (`check.ts`), in a build for the measurement (the feature `measure-play`, never a build for users, with `measure-play.conf.json` adding the scheme and `file:` to `media-src`): the two small test videos (H.264 in MP4, VP8 in WebM) tried each way in a video element asking as CORS, played, drawn into a canvas and read back. "Plays" means loaded, played, and the test video's red and blue read from the canvas (so the canvas is not tainted). Linux: this machine (Arch, WebKitGTK 2.54.4, under Xvfb), 2026-12-09, and GitHub's Ubuntu; Windows (WebView2) and macOS (WKWebView): GitHub, desktop run 48348341123.

| Way                                         | Linux (WebKitGTK)                      | Windows (WebView2)                                       | macOS (WKWebView) |
| ------------------------------------------- | -------------------------------------- | -------------------------------------------------------- | ----------------- |
| (b) the server, `http://127.0.0.1:<port>/…` | plays                                  | plays                                                    | MACSERVER         |
| a Blob URL (as before)                      | plays                                  | plays                                                    | MACBLOB           |
| the app's own scheme (`galatsa-media`)      | refused (`MEDIA_ERR_SRC_NOT_SUPPORTED`) | plays (`http://galatsa-media.localhost/…`)              | MACSCHEME         |
| (a) `file://` to the store's file           | refused (`MEDIA_ERR_SRC_NOT_SUPPORTED`) | refused ("Media load rejected by URL safety check")      | MACFILE           |

Each cell holds for both test videos where the engine plays the format at all (GitHub's Ubuntu has no H.264 for GStreamer, [0064](0064-video-and-sound.md); there only the WebM was tried). On Linux the scheme fails as the finding about `isProtocolAllowed` said; the page's origin (`tauri://localhost`) was allowed to load from `http://127.0.0.1` with CORS, so WebKitGTK does not treat it as mixed content.

**A long video to its end** (the plan: another Tauri user saw playing stop half way), played on the canvas as the editor plays it, from the server, with the whole program's memory (all its processes, `memory.rs`) just before Play and at its highest while it played:

| System                         | Video                               | Played to the end | Waits for data | Memory before → highest |
| ------------------------------ | ----------------------------------- | ----------------- | -------------- | ----------------------- |
| Linux, this machine (Xvfb)     | VP8 1080p, 50 s, 250 MB             | yes               | 0              | 429 → 445 MiB           |
| Linux, this machine (Xvfb)     | VP8 1080p, 200 s, 1 GB              | yes               | 0              | 581 → 649 MiB           |
| Linux, GitHub's Ubuntu (Xvfb)  | VP8 1080p, 240 s, 241 MB            | yes               | 0              | 757 → 864 MiB           |
| Windows, GitHub's              | H.264 1080p, 240 s, 240 MB          | yes               | 1              | 480 → 1018 MiB          |
| macOS, GitHub's                | H.264 1080p, 240 s, 240 MB          | MACLONG           |                |                         |

The same two videos on this machine played as before, from a Blob built in the page (`GALATSA_CHECK_VALUE=blob`): 250 MB 921 → 1386 MiB, 1 GB 2349 → 2388 MiB (the Blob is built when the video is first drawn, before the first sample). So the 1 GB video took about 1.7 GB less from the disk than from a Blob, and the rise while playing from the disk does not follow the file's size (+16 MiB for 250 MB, +68 MiB for 1 GB): it is the player's and the decoder's. WINBLOB

The large video files are made by FFmpeg (the lines are in `.github/workflows/desktop.yml` and, for the 1 GB one, `tests/e2e/media-measure.spec.ts`), put into a presentation by `bench/src/large-file.ts make-video`, and the presentation opened, so the video is in the store as a user's would be.

## Decision

**One way on all three systems: the server (b).** It plays on Linux, Windows and macOS (above), so the plan's rule "one mechanism for all three if it holds" decides it; neither the app's own scheme nor Tauri's plugin is used.

### The server

`media_server.rs`, on `std::net` alone (rule 5): one thread accepts, one thread serves each connection; no framework, no routes. What keeps it safe:

1. **127.0.0.1, a port the system chooses, started when first needed.** It binds `127.0.0.1:0`, never another address. It starts the first time the page asks for an address (`media_url`): when a video or a sound is first drawn on a screen, or tried as it comes in. A program that never shows one opens no port.
2. **Only what was registered, by a random key.** The page asks the program for an address for an asset's key in the store with a media type. The program accepts only an asset's key (`doc/<slot>/a/sha256-<64 hex>`), looks up the file itself (`Store::existing_path`, the store's own key checks), and registers it under 16 random bytes from the system's source (`getrandom`), new at each start and after each release. The address is `http://127.0.0.1:<port>/<32 hex digits>`; it names no path, no key of the store, no file name. A path that is not exactly `/` and 32 lowercase hex digits, or a key not registered, gets `404 Not Found` with no body and no type. The key is parsed and compared with every registered key in constant time (each byte's difference OR-ed together, no early exit, every entry compared whether or not one matched). The same asset and type share one address while any player holds it (`MediaUrls` releases it when the last player lets go, 10 s after it was last drawn, [0064](0064-video-and-sound.md)).
3. **GET and HEAD, the right Host, the app's own origin.** Any other method is `405` with `Allow: GET, HEAD`, and the connection is closed; a request with a body (`Content-Length` other than 0, or `Transfer-Encoding`) is `400`. The `Host` header must be exactly `127.0.0.1:<port>` and come once, else `400`: a page elsewhere that points a name of its own at 127.0.0.1 (DNS rebinding) is turned away. `Access-Control-Allow-Origin` names the page's origin as the program sees it in the main window (`tauri://localhost` on Linux and macOS, `http://tauri.localhost` on Windows, Tauri's default `useHttpsScheme: false`, [Tauri's configuration](https://v2.tauri.app/reference/config/)); never `*`. The video element asks as CORS (`crossOrigin = "anonymous"`, as before), so the canvas it is drawn into stays readable.
4. **`media-src` opens for this alone**: `'self' blob: data: http://127.0.0.1:*`. The port is the system's choice, so the policy, which is fixed in the program, cannot name it; no other directive changes (`connect-src` does not include it, so a script cannot fetch from the server).
5. **Limits.** A request's line and headers at most 8 KiB, else `400`; at most 32 connections at once, more are closed at once; a connection waits at most 60 s for a request or for the player to take bytes. Answers are `200` (the whole file), `206` with `Content-Range` for one range (`a-b`, `a-`, `-n`), `416` for a range past the end; several ranges, another unit or a range that is not well formed are ignored and the whole file is sent, as [RFC 9110, 14.2](https://www.rfc-editor.org/rfc/rfc9110#section-14.2) allows. `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` go with each answer. Keep-alive as HTTP/1.1 says.

**The media type comes from the asset's description**, not from the file's name, which ends in `.k`: the page passes the type the document gives the asset (`assetMediaType`), and the program accepts only `video/` or `audio/` and a subtype of lowercase letters, digits and `.+-`, so nothing else can reach a header.

**A file removed while it plays.** Each request opens the file anew. One already reading it goes on from the open file: on Unix a removed file stays readable through an open handle, and on Windows Rust's standard library opens files with `FILE_SHARE_DELETE` ([`library/std/src/sys/fs/windows.rs`](https://github.com/rust-lang/rust/blob/master/library/std/src/sys/fs/windows.rs), `OpenOptions::new`), so the store can still remove it. The next request gets `404`, and the player reports the file as missing (0064). A file that ends early (it changed) closes the connection, since the length sent can no longer be kept.

### The page

The storage backend may offer `playFrom(key, mediaType)` (`backend.ts`), which gives an address and a way to release it; the app's backend does, through `media_url` and `media_release`. The session's `playFrom(id, mediaType)` asks it for an asset in the store; for one that waits in the session (the store has not taken it) it gives none, and the players use the handle as before. The editor's players ask for an address first and a Blob only where there is none (`MediaUrls` takes either and releases the address when the last player lets go of it). When a video or a sound comes in, the import's try at playing it, and its still picture, use the address too (`probeMedia` takes one), so the file is never read into the page; its size is the size of the file given. The browsers are unchanged: they have no `playFrom`, and IndexedDB's handles are already on the disk (0065). The presentation shares the editor's `MediaUrls`, so it plays from the server too; the HTML file and the player outside the app are unchanged.

## Choices about the users' behaviour (Claude's)

- **The server starts when a video or a sound is first drawn or comes in**, not only at the press of Play: the player opens the file to show its first picture and size. A presentation without media opens no port.
- **A video that does not play from the server is not tried another way.** The players fall back to a Blob only where the program gives no address (an asset that is not in the store yet). If the server cannot start (no port), the page plays the Blob as before.
- **Nothing is said to the user about the port.** It is the machine's own address, unseen from the network; the users were told in the plan.
- **Where the plan said "stop and ask"** (A33, the users away): nothing in this part needed it. The fallback (c) was not built: the server holds on all three systems.

## Known limitations

- **A local port.** While a video or a sound is shown, the program listens on a port of 127.0.0.1. Other programs on the same machine can connect; without a registered key they get only `404`, and a web page elsewhere cannot use the address through a name of its own (the Host rule). The users were told (the plan).
- **Security-critical code we maintain ourselves.** The server is about 400 lines of our own on `std::net`, with a test for each rule; a change to it needs the same care as the store.
- **Playing that stopped half way**, reported by another Tauri user with a local server (cause unknown, the plan): a long video was played to its end on Linux and Windows (above), without stopping; one wait for data on Windows. Not seen here does not mean it cannot happen: a video that stops gives the player's error and the still picture (0064), never a blank.
- **The policy names any port of 127.0.0.1** (`http://127.0.0.1:*`) in `media-src`, since the port is chosen at each start. Only media elements may load from there; another program's server on the machine could be played from, but not read by a script.
- **The share copy in the app** (`share-copy`) still holds the originals as Blobs in the page's memory while it writes (0067, "Known limitations"): it writes through `ExportOutput.writeBlob`, which takes a Blob. An address is not a Blob. Letting the program copy them from the store, as saving does, is a later step.
- **(c) was not measured.** Tauri 2.13.0 was 11 days old (the two-week rule, L7, Claude's own habit), the server held everywhere, and D19 makes (c) the fallback only. Not measured either: (a) and the app's own scheme on Windows and macOS beyond whether they load (above).

## Alternatives considered

- **(a) `file://` addresses.** On Linux the player refused them from the app's page (above); allowing them would mean letting the page read local files, which the content policy now forbids for all but the store's media.
- **The app's own URL scheme** (`asset://`, or one of our own). Does not play on Linux (above). On Windows and macOS it plays (above), but one mechanism everywhere is simpler to keep safe, and the plan asked for one if it holds.
- **(c) Tauri's GStreamer plugin.** Linux only, a prebuilt plugin that would have to go into each of our own packages and be buildable from source, it reads files outside `assetProtocol.scope`, and it was new (the plan). The fallback if the server should fail on Linux.
- **A web server library** (with routes and middleware): rule 5 rules it out; what is needed is a few hundred lines.
- **Blobs, as before**: a video in the page's memory while it plays (0065).
