# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs the export flow of tests/e2e/export.spec.ts in WebKitGTK, with real input.

On the development page, in the system's WebKitGTK (the engine of the Linux
desktop app): a frame with a slide that follows it; the toolbar's export
menu, "The slide as PNG", a width of 640 typed into the dialog, Export: the
PNG is downloaded (WebKitGTK has no save dialog of the File System Access
API), 640 by 360 with the frame's blue in the middle. Then an export 30000
pixels wide, drawn in bands, cancelled while it runs: no file is
downloaded, and the dialog is back at the choice. Last, a slide over a
gradient background exported in one piece and in bands of tiles: the same
picture. See
docs/adr/0031-export.md.

Mouse and keys are sent to the X server with xdotool (XTEST), so they reach
WebKit the way a user's input does. Downloads are saved into a folder of
the check's own, so no dialog opens.

Needs python-gobject, WebKitGTK 6.0, xdotool and a display; run it without a
visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \\
        python3 tests/e2e/webkitgtk/export_check.py

It starts the web app's Vite server on port 5198 (or E2E_WEB_PORT) itself,
unless one is running there. Exit code 0 when every step passes.
"""

import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zlib

# Importing editor_check would leave a bytecode cache in the repository.
sys.dont_write_bytecode = True

import editor_check as base  # noqa: E402
from editor_check import GLib, Gtk, WebKit  # noqa: E402

base.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
URL = f"http://localhost:{base.PORT}/?scene=empty&lang=en"
TITLE = "Galatsa export check"
WIDTH, HEIGHT = 1280, 800
TIMEOUT_S = 240

BLUE = (0x25, 0x63, 0xEB)

# A frame filled blue, with a slide that follows it, in a new path.
MAKE = """
(() => {
  const editor = window.galatsaDev.editor();
  const fragment = {
    elements: { f: {
      type: "core/frame", typeVersion: 1, parent: null, order: "a0",
      pos: { x: 100, y: 100, space: null }, rebase: null, size: { w: 320, h: 180 },
      name: "Intro", locked: false, rev: {}, deleted: {}, dissolved: false, purged: false,
      refs: [], ext: {},
      data: { style: "rect", fill: "#2563eb", stroke: "#2563eb", strokeWidth: 0 },
    } },
    roots: ["f"], stops: {}, routes: {}, fallbackViews: {}, assets: {},
  };
  const pasted = editor.run("galatsa.basics/paste", { fragment });
  if (!pasted.ok) return JSON.stringify(false);
  const made = editor.run("galatsa.routes/add-stops-from-elements", { ids: pasted.value.ids });
  return JSON.stringify(made.ok);
})()
"""

STATE = """
(() => {
  if (!window.__galatsaPointer) {
    window.__galatsaPointer = { x: null, y: null };
    window.addEventListener("pointermove", (e) => {
      window.__galatsaPointer = { x: e.clientX, y: e.clientY };
    }, true);
  }
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const box = document.querySelector("dialog.galatsa-export[open]");
  return JSON.stringify({
    pointer: window.__galatsaPointer,
    dialog: box !== null,
    phase: editor.exports.state.phase,
    progress: box !== null && box.querySelector("progress") !== null,
    exportButton: box !== null && box.querySelector('[data-action="export"]') !== null,
    width: box && box.querySelector('[data-option="width"] input')?.value,
    name: box && box.querySelector('[data-id="export-file-name"]')?.value,
    notice: document.querySelector(".galatsa-ui")?.textContent.includes("Exported to") ?? false,
  });
})()
"""

# The client rectangle of what a CSS selector finds.
RECT = """
(() => {
  const el = document.querySelector(%s);
  if (!el) return JSON.stringify(null);
  const r = el.getBoundingClientRect();
  return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height });
})()
"""


# A slide of the view over a gradient background, exported in one piece and
# in bands of three tiles across (each 600 pixels wide); the downloads are
# caught in the page and compared there. Reports the pixels off by more
# than a rounding, and the rows and columns along tiles' edges that differ
# over a tenth of their length (seams).
TILES = """
(() => {
  if (window.__tiles) return JSON.stringify(window.__tiles);
  window.__tiles = { state: "running" };
  const editor = window.galatsaDev.editor();
  const files = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    files.push(fetch(this.href).then((r) => r.arrayBuffer()));
  };
  editor.run("editor.canvas/set-background", {
    fill: { kind: "linear", from: "#fde68a", to: "#1e3a8a", angle: 30 },
  });
  editor.services.camera.fit({ x: 0, y: 0, w: 600, h: 400 }, null);
  editor.run("galatsa.routes/add-stop-from-view");
  const once = async () => {
    editor.exports.open({});
    const c = editor.exports.initialChoice();
    await editor.exports.start({ ...c, options: { width: 600 } });
    const bitmap = await createImageBitmap(
      new Blob([await files[files.length - 1]], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    return { w: bitmap.width, h: bitmap.height,
             data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data };
  };
  (async () => {
    try {
      const whole = await once();
      editor.exports.useRenderOptions({
        limits: { maxSide: 65535, maxPixels: 1 }, tilePixels: 600 * 40, tileSide: 200 });
      const tiled = await once();
      const { w, h } = whole;
      const rows = new Array(h).fill(0);
      const columns = new Array(w).fill(0);
      let differing = 0;
      for (let i = 0; i < whole.data.length; i += 4) {
        let most = 0;
        for (let c = 0; c < 3; c++)
          most = Math.max(most, Math.abs(whole.data[i + c] - tiled.data[i + c]));
        if (most <= 2) continue;
        differing++;
        rows[Math.floor(i / 4 / w)]++;
        columns[(i / 4) % w]++;
      }
      const seams = [
        ...rows.map((n, y) => [n, y]).filter(([n, y]) => (y % 40 === 0 || y % 40 === 39) && n > w / 10),
        ...columns.map((n, x) => [n, x]).filter(([n, x]) => (x % 200 === 0 || x % 200 === 199) && n > h / 10),
      ];
      window.__tiles = { state: "done", size: [w, h, tiled.w, tiled.h], differing, seams };
    } catch (error) {
      window.__tiles = { state: "error", error: String(error) };
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
  })();
  return JSON.stringify(window.__tiles);
})()
"""


def read_png(path: str):
    """Width, height and the RGB(A) rows of an 8-bit PNG, unfiltered."""
    with open(path, "rb") as f:
        data = f.read()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    at = 8
    idat = b""
    width = height = channels = None
    while at < len(data):
        (length,) = struct.unpack(">I", data[at : at + 4])
        kind = data[at + 4 : at + 8]
        body = data[at + 8 : at + 8 + length]
        (crc,) = struct.unpack(">I", data[at + 8 + length : at + 12 + length])
        assert crc == zlib.crc32(kind + body), f"CRC of {kind!r}"
        if kind == b"IHDR":
            width, height, depth, colour = struct.unpack(">IIBB", body[:10])
            assert depth == 8, depth
            channels = {2: 3, 6: 4}[colour]
        elif kind == b"IDAT":
            idat += body
        at += 12 + length
    raw = zlib.decompress(idat)
    stride = width * channels
    rows = []
    previous = bytearray(stride)
    for y in range(height):
        line = raw[y * (stride + 1) : (y + 1) * (stride + 1)]
        kind, row = line[0], bytearray(line[1:])
        for i in range(stride):
            a = row[i - channels] if i >= channels else 0
            b = previous[i]
            c = previous[i - channels] if i >= channels else 0
            if kind == 1:
                row[i] = (row[i] + a) & 0xFF
            elif kind == 2:
                row[i] = (row[i] + b) & 0xFF
            elif kind == 3:
                row[i] = (row[i] + (a + b) // 2) & 0xFF
            elif kind == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pred = a if pa <= pb and pa <= pc else b if pb <= pc else c
                row[i] = (row[i] + pred) & 0xFF
        rows.append(bytes(row))
        previous = row
    return width, height, channels, rows


def scenario(files: dict):
    """The steps. Yields ("js", source), ("wait", ms), ("xdo", args) and ("files",)."""

    def state():
        return (yield ("js", STATE))

    def until(test, what: str, timeout: float = 20):
        deadline = time.time() + timeout
        while True:
            s = yield from state()
            if s is not None and test(s):
                return s
            if time.time() > deadline:
                raise AssertionError(f"{what}: {json.dumps(s)[:2000]}")
            yield ("wait", 100)

    yield from until(lambda s: True, "the editor did not start", 90)
    made = yield ("js", MAKE)
    assert made is True, made
    window = base.xdo("search", "--name", TITLE).split()[0]
    base.xdo("windowfocus", window)

    def move(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(y))])

    yield move(WIDTH * 0.5, HEIGHT * 0.5)
    s = yield from until(lambda s: s["pointer"]["x"] is not None, "pointer")
    dx = WIDTH * 0.5 - s["pointer"]["x"]
    dy = HEIGHT * 0.5 - s["pointer"]["y"]

    def click(selector: str):
        r = yield ("js", RECT % json.dumps(selector))
        assert r is not None, ("not found", selector)
        yield move(r["x"] + r["w"] / 2 + dx, r["y"] + r["h"] / 2 + dy)
        yield ("xdo", ["click", "1"])
        yield ("wait", 300)

    def menu():
        yield from click('[data-id="editor/export-menu"]')
        yield from click('[role="menuitem"][data-id="galatsa.export-png/slide"]')
        return (yield from until(lambda s: s["dialog"], "the export dialog"))

    def width(value: str):
        yield from click('dialog.galatsa-export [data-option="width"] input')
        yield ("xdo", ["key", "ctrl+a"])
        yield ("xdo", ["type", "--delay", "30", value])
        yield ("xdo", ["key", "Tab"])
        yield ("wait", 200)
        s = yield from state()
        assert s["width"] == value, s

    # The slide as PNG, 640 pixels wide: downloaded, 640 by 360, blue in the middle.
    s = yield from menu()
    assert s["name"] == "Untitled presentation – 1 Intro.png", s
    yield from width("640")
    yield from click('dialog.galatsa-export [data-action="export"]')
    deadline = time.time() + 30
    while True:
        f = yield ("files",)
        if f["saved"]:
            break
        if f["failed"] or time.time() > deadline:
            raise AssertionError(f"download: {f}")
        yield ("wait", 100)
    assert os.path.basename(f["saved"]) == "Untitled presentation – 1 Intro.png", f
    w, h, channels, rows = read_png(f["saved"])
    assert (w, h) == (640, 360), (w, h)
    middle = rows[180][320 * channels : 320 * channels + 3]
    assert tuple(middle) == BLUE, ("the frame's blue in the middle", tuple(middle))
    yield from until(lambda s: not s["dialog"] and s["notice"], "the dialog closed")

    # A large export, cancelled while it runs: nothing is downloaded.
    files["saved"] = None
    files["started"] = 0
    yield from menu()
    yield from width("30000")
    yield from click('dialog.galatsa-export [data-action="export"]')
    yield from until(lambda s: s["progress"], "the progress")
    yield from click('dialog.galatsa-export [data-action="cancel"]')
    yield from until(lambda s: s["phase"] == "choosing" and s["exportButton"], "back at the choice")
    yield ("wait", 1000)
    f = yield ("files",)
    assert f["started"] == 0 and f["saved"] is None, ("nothing downloaded", f)

    # In bands of tiles, the same picture: no seam, no pixel off by more than
    # a rounding (each tile drawn on a canvas of at least MIN_TILE_PIXELS,
    # docs/adr/0031-export.md).
    yield from click('dialog.galatsa-export [data-action="close"]')
    deadline = time.time() + 60
    while True:
        t = yield ("js", TILES)
        if t["state"] != "running":
            break
        if time.time() > deadline:
            raise AssertionError(f"tiles: {t}")
        yield ("wait", 200)
    assert t["state"] == "done", t
    assert t["size"] == [600, 338, 600, 338], t
    assert t["seams"] == [], t
    assert t["differing"] == 0, t


def main() -> int:
    server = base.start_server()
    data = tempfile.mkdtemp(prefix="galatsa-webkit-")
    downloads = os.path.join(data, "downloads")
    os.makedirs(downloads)
    files: dict = {"saved": None, "failed": None, "started": 0}
    outcome = {"ok": False, "error": None}
    try:
        session = WebKit.NetworkSession.new(os.path.join(data, "data"), os.path.join(data, "cache"))

        def on_download(_session, download) -> None:
            files["started"] += 1

            def decide(d, suggested: str) -> bool:
                d.set_destination(os.path.join(downloads, suggested or "export.png"))
                return True

            def finished(d) -> None:
                if files["failed"] is None:
                    files["saved"] = d.get_destination()

            def failed(_d, error) -> None:
                files["failed"] = error.message

            download.connect("decide-destination", decide)
            download.connect("finished", finished)
            download.connect("failed", failed)

        session.connect("download-started", on_download)
        Gtk.init()
        loop = GLib.MainLoop()
        view = WebKit.WebView(network_session=session)
        window = Gtk.Window(title=TITLE)
        window.set_default_size(WIDTH, HEIGHT)
        window.set_child(view)
        window.present()
        steps = scenario(files)

        def advance(value=None) -> None:
            try:
                step = steps.send(value)
            except StopIteration:
                outcome["ok"] = True
                loop.quit()
                return
            except Exception as error:  # an assertion, or xdotool failing
                outcome["error"] = f"failed: {error!r}"
                loop.quit()
                return
            kind = step[0]
            if kind == "wait":
                GLib.timeout_add(step[1], lambda: (advance(), False)[1])
            elif kind == "files":
                GLib.idle_add(lambda: (advance(dict(files)), False)[1])
            elif kind == "xdo":
                try:
                    base.xdo(*step[1])
                except subprocess.CalledProcessError as error:
                    outcome["error"] = f"failed: xdotool {step[1]}: {error.stderr}"
                    loop.quit()
                    return
                GLib.timeout_add(20, lambda: (advance(), False)[1])
            else:

                def done(source, result) -> None:
                    try:
                        value = source.evaluate_javascript_finish(result)
                        advance(json.loads(value.to_string()))
                    except GLib.Error as error:
                        outcome["error"] = f"failed: {error.message}"
                        loop.quit()

                view.evaluate_javascript(step[1], -1, None, None, None, done)

        def on_load(_view, event) -> None:
            if event == WebKit.LoadEvent.FINISHED and not on_load.started:
                on_load.started = True
                advance()

        on_load.started = False
        view.connect("load-changed", on_load)
        GLib.timeout_add_seconds(
            TIMEOUT_S, lambda: (outcome.update(error="failed: timeout"), loop.quit())[1] or False
        )
        version = f"{WebKit.get_major_version()}.{WebKit.get_minor_version()}.{WebKit.get_micro_version()}"
        print(f"WebKitGTK {version}", flush=True)
        view.load_uri(URL)
        loop.run()
    finally:
        shutil.rmtree(data, ignore_errors=True)
        if server:
            server.terminate()
    print("done: every step passed" if outcome["ok"] else outcome["error"], flush=True)
    return 0 if outcome["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
