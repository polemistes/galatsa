# 0064 Video and sound

- Status: proposed
- Date: 2026-12-07
- Code: `packages/extensions/media` (the element types `galatsa.media/video` and `galatsa.media/audio`, their reader and drawing in `view.ts`, the reading of a file's header in `facts.ts`, the commands, fields and the importer in `index.ts`); in `packages/renderer`: the players (`MediaPlayers`, `MediaUrls`, `media.ts`), the try at playing a file (`probeMedia`, `media-probe.ts`), a video element unseen in the page (`media-element.ts`), `ImageSource.busy` (`images.ts`), `drawMedia` in the draw context and the renderer's `media` option; in `packages/extension-api`: `MediaDrawRequest`, `MediaState`, `MediaDrawn` and `DrawContext.drawMedia` (`draw.ts`), `MediaService` and `EditorServices.media` (`services.ts`), `AssetStore.put`'s `media` (`transfer.ts`), interface 1.39; in `packages/editor`: the media assets in the session's store (`assets.ts`), their still pictures as image levels (`images.ts`), the players of the canvas (`editor.ts`); in `packages/player`: the players of the stage, starting and stopping at the slides, a click and K (`player.ts`, `keys.ts`); in `packages/extensions/export-html`: a video's still pictures in the page (`html.ts`).
- Tests: `packages/extensions/media/src/media.test.ts` (the total reader, two copies merged, the copy to share, the commands, drawing in each state, file headers, random data); `packages/format/src/media.test.ts` (save and open); `packages/extensions/export-html/src/html.test.ts` (the still pictures, never the video); `tests/e2e/media.spec.ts` (Chromium, Firefox, and WebKit in GitHub; the video's colours on the canvas, paused and playing); `tests/e2e/webkitgtk/media_check.py` (the engine of the Linux app, the same colours); the check `media` in `apps/desktop/src/check.ts` (the app on Linux, macOS and Windows: which formats play, and the test video's red and blue on the canvas); `packages/renderer/src/images.test.ts` (waiting for the source's lookup); a video in `tests/e2e/export-svg.spec.ts` (PNG and SVG) and `tests/e2e/export-html.spec.ts` (the file opened from disk); the measurements in `tests/e2e/media-measure.spec.ts` (with `MEDIA_MEASURE_DIR`). The test files are in `tests/e2e/fixtures/media`, made with FFmpeg (its `README.md`).

## Context

Package F3-09a of the plan: videos and sounds on the canvas, played in the editor and in the presentation, started when their slide is reached or at a click, stopped when the path leaves the slides that show them, with trimming, repeat, volume and a still picture. The data was fixed by [0001](0001-document-model-and-file-format.md), section 3.4: `asset`, `trim`, `play`, `loop`, `volume`, `poster`; the still picture is derived and stored as a reduced version beside the asset ([0012](0012-images-and-assets.md)). Videos are embedded in the file (D3, the user's decision); large ones beside the file, the exports and the packages on Linux are F3-09b. Question S5 to the users (formats) was answered on 2026-12-07 (D14, the users): the program is for everyone who makes presentations and is to support all the common video formats. With it (D15, the users): a video is not to be in memory several times, and the storage may be changed for it (below, "Known limitations"); and (D16, the users) converting videos is put aside for now: the program plays the formats the engines play themselves, and the import's messages cover the rest.

The plan asked for a measurement first: (A) the renderer draws the video's pictures into the canvas, so order, clipping in frames, zoom and rotation work as for anything else, or (B) a video element laid over the canvas, cheap but always on top. A if it holds, else B with the limitation written down.

## Measurements

A video of 1920 by 1080 pictures at 30 a second (FFmpeg's `testsrc2`, 12 s), presented full screen at 1920 by 1080, way A, eight seconds measured after 1.5 s of playing. "Draws" are the canvas's frames, "dropped" the video's own count (`getVideoPlaybackQuality`). On this Linux machine (Arch, a desktop processor and graphics), 2026-12-07:

| Engine                                    | Format       | Draws a second | A draw, median / 95 % | Pictures dropped |
| ----------------------------------------- | ------------ | -------------- | --------------------- | ---------------- |
| Chromium (Playwright's)                   | VP9 in WebM  | 29.96          | 7.4 / 8.4 ms          | 0 of 240         |
| Firefox (Playwright's)                    | VP9 in WebM  | 24.97          | 7 / 8 ms              | 0 of 240         |
| WebKitGTK 2.54.4 (the Linux app's engine) | H.264 in MP4 | 30.06          | 9 / 11 ms             | 0 of 241         |

Way A holds: no picture dropped, and a draw takes well under a picture's 33 ms. **A is chosen**; B was not built. Firefox draws the canvas 25 times a second for a video of 30: it tells of a new picture (`requestVideoFrameCallback`) less often than it shows them; the video itself drops nothing. Playwright's WebKit (Safari's engine) runs only in GitHub and is not measured. Under Xvfb, WebKitGTK decoded the first picture of the 1080p VP9 file and then failed ("Failed to decode frame"); the same in H.264 played, and the small VP8 test file plays, so VP9 at that size depends on the system's GStreamer.

Which formats the app plays, from the check `media` in the app (`apps/desktop/src/check.ts`, a small VP8 file in WebM and an H.264 file in MP4), 2026-12-07 and 2026-12-08:

| System                                                  | WebM (VP8)               | MP4 (H.264)   |
| ------------------------------------------------------- | ------------------------ | ------------- |
| Linux, this machine (Arch, WebKitGTK 2.54.4, GStreamer) | plays                    | plays         |
| Linux, GitHub's Ubuntu (no extra GStreamer plugins)     | plays                    | does not play |
| macOS, GitHub's (WKWebView)                             | plays (no still picture) | plays         |
| Windows, GitHub's (WebView2)                            | plays                    | plays         |

On Linux MP4 depends on the GStreamer plugins installed: on this machine H.264 is decoded by `avdec_h264` from `gst-libav` (`gst-inspect-1.0`); F3-09b makes the plugins dependencies of the packages.

Three things the engines do that the first version did not handle, found by the checks in the app and in GitHub:

- **WebKitGTK draws a video's pictures into a canvas only from a video element laid out in the page.** From one outside the page, hidden with `display: none` or placed off the screen, every point comes out see-through, while playing too; one pixel in the page's corner, see-through (`opacity: 0`), draws (measured in WebKitGTK 2.54.4 under Xvfb, WebM and MP4). The first checks counted the canvas's draws and not what was drawn, so they passed while the video was invisible on the Linux app's canvas, and its still picture was empty.
- **WebKit on macOS gives a WebM no picture size in the import's try** (not after 3 s, a seek or a moment of playing), while the canvas plays it, **and taints a canvas a WebM is drawn into** ("SecurityError: The operation is insecure." on reading it), also with the element asking for its Blob URL as CORS. So a WebM gets no still picture on macOS; MP4 does.
- **Firefox plays no sound file where the machine has no way out for sound** (`NS_ERROR_DOM_MEDIA_MEDIASINK_ERR`, GitHub's Ubuntu); a video with sound plays. The tests there get a sound server whose speaker goes nowhere.

The memory a file of 250 MB takes (VP8, 50 s; just under the import limit of 256 MiB, [0012](0012-images-and-assets.md)), as the resident memory of the browser's processes, added through the import and then presented:

| Engine   | Before  | After adding        | Playing  |
| -------- | ------- | ------------------- | -------- |
| Chromium | 581 MB  | +1103 MB (in 3.3 s) | +1535 MB |
| Firefox  | 1080 MB | +1202 MB (in 2.0 s) | +1048 MB |

The session holds an asset's bytes in memory ([0006](0006-storage-and-sessions.md), section 4.4), and playing needs them again as a `Blob`, so a video is in memory at least twice, and more while it is read in. Under known limitations: changing it changes `packages/storage`, which the plan reserves for the users' go-ahead.

## Decision

### The data

Layout version 1, by [0001](0001-document-model-and-file-format.md), section 3.4. One element type for each kind, since they are drawn differently; the data is the same.

| Key      | Value                                                                | Default                   |
| -------- | -------------------------------------------------------------------- | ------------------------- |
| `asset`  | The asset's id; the asset's description says its media type and size | (required)                |
| `trim`   | `{ start, end }` in seconds of the file; `end` null for its end      | `{ start: 0, end: null }` |
| `play`   | `"arrival"` (when the slide is reached) or `"click"`                 | `"arrival"`               |
| `loop`   | Repeat from `start` at `end`                                         | false                     |
| `volume` | 0 to 1                                                               | 1                         |
| `poster` | The moment of the still picture, in seconds of the file (video only) | 0                         |

The reader is total and lenient: a value of the wrong form is its default and reported; `volume` is held to 0–1; an `end` before `start` is no end. `trim` is one plain value (a JSON object), as the plan fixed: two people who change its start and its end at the same time keep one of the two (known limitations). Nothing is hidden inside the element: there is no collection, and the asset is the element's whole content.

### Files coming in

One importer, `galatsa.media/files`, for drop, paste and the file dialog, in both modes. It knows a file by its header, not its name (`sniffMedia`: MP4/MOV/M4A boxes, WebM/Matroska, Ogg, MP3, AAC, WAV, FLAC; HEIF and AVIF pictures, which are MP4 boxes too, are not media), and reads from it the kind, the picture's size and the codecs (`mediaFacts`). The host's asset store puts the bytes once, by their hash, and tries them in a media element of the browser's own (`probeMedia`, at most 15 s): whether the first picture or sound decodes, the size and length (the size the browser shows goes before the header's: a phone's video filmed upright has its turn in the header's matrix), and a video's picture at moment 0 as a PNG, from which the reduced versions are made as for an image ([0012](0012-images-and-assets.md); only when the long side is at least 384 pixels, as for images). A video that has given its first data without its size is waited for (up to 3 s), sought, and then played a moment, muted; a still picture that would be empty (nothing drawn at 16 points) is tried again, then after a moment of playing, and if it stays empty none is stored (the film strip shows). The answer comes back in `AssetStore.put`'s `media` (interface 1.39), and the importer gives a notice:

- the machine does not play it: inserted, with a message on it, and the advice that MP4 with H.264 plays almost everywhere;
- it plays, but its format is not one every engine plays (anything but H.264 with AAC or MP3 in MP4): the same advice, with the format named.

Programs cannot convert video (no codecs of our own, R13), so advice is all it can give.

### Formats

Checked against MDN's guide to media containers (<https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Containers>, read 2026-12-07) and caniuse's data for WebM (<https://raw.githubusercontent.com/Fyrd/caniuse/main/features-json/webm.json>):

- **MP4** is supported by every major browser; with H.264 video and AAC sound it is the safest choice. Firefox plays H.264 through the system's media framework, so it depends on the system (the Chromium Playwright builds lacks it, which `media.spec.ts` uses for the message of a file that does not play). In the Linux app, WebKitGTK plays it through GStreamer with the plugins installed (F3-09b makes them dependencies of the packages).
- **WebM** is supported by every current browser; Safari fully from 16.0 on macOS (14.1–15.6 with macOS 11.3 or later) and from 17.4 on iOS; older ones partly or not.
- **Ogg** is not played by Chrome and Edge for video, by MDN's table; Safari from 18.4, sound only.
- **QuickTime (MOV)** only by Safari, and not every file.

Every format the engine plays comes in and plays (D14: all the common formats); MP4 with H.264 is what the program recommends where a file may not play everywhere, and WebM gets the "perhaps not everywhere" notice.

### Playing: way A

`DrawContext.drawMedia` (interface 1.39) asks the host for the current picture of a video at a place, or for a sound to be known; it answers with the state (`loading`, `paused`, `playing`, `blocked`, `unsupported`, `missing`) and whether a picture was drawn. The renderer gives it only to frames on a screen (the canvas, the stage), never to thumbnails, exports or the notes' pictures: those draw the still picture through `drawImage` of the asset, whose image levels are the stored reduced versions (a media asset's original is never read as an image).

The players (`MediaPlayers`, one per screen: the editor's canvas, the presentation's stage) keep a media element for each element drawn, made when first drawn and, for a video, put in the page unseen (one pixel in the corner, see-through, out of the pointer's way and hidden from screen readers; `placeUnseen`, `media-element.ts`), since WebKitGTK draws pictures only from such an element (above); with one Blob URL per asset shared between them (`MediaUrls`). While one plays, `requestVideoFrameCallback` (or animation frames where there is none) asks the screen to draw again. An element no longer drawn and not playing is let go after 10 s, so that panning past videos does not hold them all. Trim: playing starts at `start` (or where it was paused), stops or repeats at `end`. The element's error says whether the file is missing (no bytes) or this machine does not play it.

A video's view draws the current picture; else the still picture; else a film strip. Over a paused video it draws a play button, and a message for a file that does not play or is missing. A sound is a small rounded box with a speaker, blue while it plays, also in the presentation, so that it can be clicked.

### In the editor and the presentation

- In the editor a video or sound plays only from the properties panel's buttons (Play or pause, End playing) or their commands (`galatsa.media/toggle-play`, `galatsa.media/stop`), which write nothing to the document. Starting the presentation pauses the canvas's.
- The presentation (`packages/player`) plays its own. When the camera has come to rest at a slide, a medium drawn there that was not drawn before starts if its `play` is `"arrival"`; one no longer drawn stops (back at its still picture). One that stays in the picture from one slide to the next keeps playing. Elements shown one at a time start when they appear. Nothing starts or stops while the presenter roams: one that plays goes on, also out of the picture.
- A click on a video or sound in the presentation plays or pauses it and does not go on; the pointer shows a hand over it. K (and the keyboard's play/pause key) plays or pauses what is on the screen; with nothing there the status says so.
- The browser may refuse sound that starts without the user's act (`NotAllowedError`): the state is `blocked`, a play button is drawn, and a click or K starts it. A presentation is started and driven by keys, so in the tests it was never refused.
- The notes window and the second screen ([0042](0042-presenter-screen.md)) show the slide's pictures as thumbnails: the still picture. Only the stage, where the audience looks, plays.

### A background sound (F3-09b, interface 2.2)

A video or sound may play on over the next slides: `across` in its data (default false), "Play on over the next slides (background sound)" in the section "Playing". Started by the presentation (at its slide, or by a click or K), it is not stopped when the path goes on to slides that do not show it; it plays until it ends, is paused, another one with `across` starts (that one stops it: two background sounds never play at once), or the presentation ends. Back at its own slide it is not started again from `start`. K pauses and plays it also from another slide, with what is on the screen. `MediaDrawRequest.across` (optional, since 2.2) carries it to the player; nothing else in the interface changed, and an extension written for 2.1 works unchanged. A file written with it opens in an older version as a sound that stops at its slide's end (the reader of 2.1 ignores the key).

Tests: `media.test.ts` (read, written, merged from two copies, the copy to share), `tests/e2e/media.spec.ts` ("a background sound plays on over the next slides, and K pauses it there", Chromium and Firefox).

### Exports

PNG, JPG, PDF and SVG draw the still picture (the export never plays). The canvas draws a video from its element, so the still picture may not have been looked up when an export starts; the picture waits while the image source finds out an asset's versions (`ImageSource.busy`) and then asks again at once, as it waits for images that are decoding. The HTML file carries a video's stored still pictures and shows them until it plays; the video and sound go into the file up to a measured limit, or beside it in a folder ([0035](0035-html-export.md), "Video and sound").

### Quick and advanced

Quick mode: insert (the importer), play and pause, end playing, and when it starts (`play`). Advanced mode adds the section "Playing": repeat, volume, start and end, and the still picture's moment (video only).

## User behaviour (Claude's choices)

- A video starts by itself when its slide is reached (`play` defaults to `"arrival"`), as the plan's list puts first; "on click" is the other choice.
- K and the keyboard's play/pause key play and pause; a click on the video does too, and never goes on to the next slide (the plan's trap). Space stays "next".
- In the editor, nothing plays by being clicked or selected: the canvas is for arranging, and a click selects. Play is in the panel.
- The still picture stored is the picture at moment 0, made when the file comes in; `poster` moves the picture shown on a screen once the video has loaded there, but not the stored one (thumbnails, exports, the HTML file show moment 0). Making a new stored picture when `poster` changes would mean reading the whole video again.
- A video stops when the path goes to a slide that does not show it, and keeps playing across slides that do; returning to its slide starts it from `start` again, not where it was. One marked `across` is the exception (above).
- A background sound is a choice in advanced mode, beside repeat; it is off by default, so nothing plays on that the user did not ask for. A new one stops the old, as a new piece of music would.
- `trim.end` as 0 in the panel means the file's end.
- A sound is drawn in the presentation too (as the speaker), so it can be clicked and is seen to play.
- A video's default size is half the view's shorter side in its proportions (16:9 when its size is unknown); a sound's speaker is 12 % of it.

## Known limitations

- **A video is in memory at least twice** (the session's bytes and the playing `Blob`), more while it comes in: a file of 250 MB took about 1.1 GB more in both browsers. The users have said it is not to be (D15). Solved by [0065](0065-assets-as-blobs.md) (interface 2.0): the session holds the store's `Blob`, playing uses it, and there is no import limit; a file of 1 GB raises the memory by what the player needs, as much for 250 MB as for 1 GB. Large videos beside the file are F3-09b.
- **Two people changing the trim at the same time**: one of start and end is kept (one plain value, as the plan fixed).
- **The stored still picture is from moment 0**, whatever `poster` says (above).
- **Firefox draws a playing video 25 times a second** for a video of 30 (measured above).
- **VP9 at 1080p did not play in WebKitGTK under Xvfb** (the first picture only); H.264 and VP8 did. Which formats the app plays on Linux depends on the system's GStreamer plugins; the app's check reports it.
- **Sound that continues across slides** (background music) is not here; F3-09b.
- **The HTML file shows a video's still picture only**; F3-09b puts the video in it.
- **No volume or mute in the presentation's controls**; the element's `volume` holds.
- **A video playing goes on while the presenter roams**, heard also when it is out of the picture, until the path goes to a slide.
- **A WebM on macOS has no still picture**: WebKit gives the import's try no picture size and taints a canvas a WebM is drawn into, so its picture cannot be read back (above). It plays and shows on the canvas; thumbnails, exports and the HTML file show the film strip. Its import waits about 3 s for the size first. The app's check verifies only that it plays. MP4 has its still picture there.
- **A video with see-through pictures** (WebM with alpha) that is empty at the 16 points tried gets no still picture.
- **A machine without a way out for sound**: Firefox will not play a sound file there, and the program says the machine does not play it.
- The speed was measured on one machine only (above); Playwright's WebKit is not measured, nor the app on macOS and Windows. The users try their own videos there (the plan).

## Alternatives considered

- **Way B, a video element over the canvas**: not needed, since A holds; it would lie on top of everything, outside frames' clipping, and could not be turned with the camera.
- **The still picture in the document** (`data`): derived data, kept beside the asset as images' reduced versions are ([0012](0012-images-and-assets.md), the plan).
- **Playing on a click in the editor**: a click selects; a second kind of click would be one more thing to learn and to get wrong when arranging.
- **One element type for both**: the drawing, the fields (poster) and the size differ; the data does not, so both read it with the same reader.
