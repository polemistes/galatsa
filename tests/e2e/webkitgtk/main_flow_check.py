# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs the main flow of tests/e2e/main-flow.spec.ts in WebKitGTK, with real input.

The flow, in the system's WebKitGTK (the engine of the Linux desktop app),
on the development page (apps/web) as a first visitor sees it: a text typed
with the text tool, a rectangle drawn with the mouse, and an image from a
file through the toolbar's button; a path of three slides from the path
panel (the visible area, then the rectangle and the image, each clicked on
the canvas); saved as a file (WebKit downloads it) and opened again with
the toolbar's button, with everything there; then presented with the
toolbar's Present button: next, next, previous, a drag that pauses the path
and Backspace back to the slide, and Escape back to the editor.

Mouse and keys are sent to the X server with xdotool (XTEST), so they reach
WebKit the way a user's input does. The window answers the file chooser
itself (WebKitWebView::run-file-chooser) with the picture or the saved
file, and saves downloads into a folder of its own, so no dialog opens.

Needs python-gobject, WebKitGTK 6.0, xdotool and a display; run it without a
visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \\
        python3 tests/e2e/webkitgtk/main_flow_check.py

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
URL = f"http://localhost:{base.PORT}/?lang=en"
TITLE = "Galatsa main flow check"
WIDTH, HEIGHT = 1280, 800
TIMEOUT_S = 300

# The picture inserted from a file: teal with a yellow middle.
IMAGE_EDGE = (0x0F, 0x76, 0x6E)
IMAGE_MIDDLE = (0xFD, 0xE0, 0x47)

# What the page tells about itself. `__galatsaPointer` is where the page last
# saw the pointer, to find the page in the window.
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
  const live = editor.live;
  const ids = [...live.ids()].filter((id) => !live.isGone(id));
  const typeOf = (id) => editor.scene.element(id)?.type ?? "?";
  const elements = ids.map((id) => {
    const at = live.worldOrigin(id);
    return {
      id,
      type: typeOf(id),
      x: Math.round(at.x),
      y: Math.round(at.y),
      data: JSON.stringify(editor.scene.element(id).data),
    };
  });
  const deleted = (r) => Object.keys(r.deleted ?? {}).length > 0;
  const stops = editor.doc.getMap("stops").toJSON();
  const paths = Object.values(editor.doc.getMap("routes").toJSON())
    .filter((r) => !deleted(r))
    .map((route) =>
      Object.values(route.entries)
        .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
        .map(({ stop }) => {
          const view = stops[stop].view;
          return view.kind === "element" ? typeOf(view.element) : null;
        }),
    );
  const root = document.querySelector(".galatsa-player");
  let view = null;
  let middle = null;
  if (editor.presenting) {
    const picture = editor.presenting.presentation.picture();
    view = picture.kind === "view" ? picture.view : null;
    const canvas = document.querySelector(".galatsa-player .gp-stage canvas");
    if (canvas) {
      const d = canvas.getContext("2d").getImageData(
        Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
      middle = [d[0], d[1], d[2]];
    }
  }
  return JSON.stringify({
    elements,
    paths,
    slides: document.querySelectorAll(
      'ol[aria-label="Slides in the path"] > li').length,
    selection: [...editor.selection],
    editing: editor.textEdit.id,
    tool: editor.tools.current,
    docMarked: window.__galatsaMark === editor.doc,
    presenting: root !== null,
    phase: root ? root.dataset.phase : null,
    position: root ? Number(root.dataset.position) : null,
    view,
    middle,
    fullscreen: document.fullscreenElement !== null,
    focused: document.activeElement && document.activeElement.className,
    pointer: window.__galatsaPointer,
    dialog: [...document.querySelectorAll("dialog[open]")].map((d) =>
      d.getAttribute("aria-label") || d.querySelector("h1, h2")?.textContent || ""),
  });
})()
"""

# The client rectangle of what a CSS selector finds, or of the button whose
# text or label is `name` (within `within`, a CSS selector, when given).
RECT = """
(() => {
  const [selector, name, within] = %s;
  let el = null;
  if (selector) el = document.querySelector(selector);
  else {
    const scope = within ? document.querySelector(within) : document;
    // The button's own text, without what is hidden from screen readers.
    const text = (b) => {
      const copy = b.cloneNode(true);
      copy.querySelectorAll('[aria-hidden="true"]').forEach((e) => e.remove());
      return copy.textContent.trim();
    };
    el = [...scope.querySelectorAll("button")].find((b) =>
      b.getAttribute("aria-label") === name || text(b) === name) ?? null;
  }
  if (!el) return JSON.stringify(null);
  const r = el.getBoundingClientRect();
  return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height });
})()
"""

# The screen rectangle of an element on the canvas, in client coordinates.
BOUNDS = """
(() => {
  const editor = window.galatsaDev.editor();
  const b = editor.renderer.screenBounds(%s);
  const c = document.querySelector(".galatsa-canvas").getBoundingClientRect();
  return JSON.stringify(b && { x: c.x + b.x, y: c.y + b.y, w: b.w, h: b.h });
})()
"""


def png(path: str) -> None:
    """Writes the picture to insert: 320 by 200, teal with a yellow middle."""
    width, height = 320, 200
    rows = []
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            inside = 100 <= x < 220 and 60 <= y < 140
            row += bytes(IMAGE_MIDDLE if inside else IMAGE_EDGE)
        rows.append(bytes(row))

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)))
        f.write(chunk(b"IDAT", zlib.compress(b"".join(rows))))
        f.write(chunk(b"IEND", b""))


def scenario(files: dict, picture: str):
    """The steps. Yields ("js", source), ("wait", ms), ("xdo", args) and ("files",)."""

    def state():
        return (yield ("js", STATE))

    def until(test, what: str, timeout: float = 20):
        """Probes until `test(state)` holds; returns that state."""
        deadline = time.time() + timeout
        while True:
            s = yield from state()
            if s is not None and test(s):
                return s
            if time.time() > deadline:
                raise AssertionError(f"{what}: {json.dumps(s)[:2000]}")
            yield ("wait", 100)

    yield from until(lambda s: True, "the editor did not start", 90)
    s = yield from state()
    assert s["elements"] == [], s
    window = base.xdo("search", "--name", TITLE).split()[0]
    # No window manager under Xvfb: give the window the keyboard focus directly.
    base.xdo("windowfocus", window)

    def move(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(y))])

    # Where the page is in the window: the page reports the pointer.
    yield move(WIDTH * 0.5, HEIGHT * 0.5)
    s = yield from until(lambda s: s["pointer"]["x"] is not None, "pointer")
    dx = WIDTH * 0.5 - s["pointer"]["x"]
    dy = HEIGHT * 0.5 - s["pointer"]["y"]

    def to(x: float, y: float):
        """Moves the pointer to a point of the page."""
        return move(x + dx, y + dy)

    def rect(selector=None, name=None, within=None):
        r = yield ("js", RECT % json.dumps([selector, name, within]))
        assert r is not None, ("not found", selector, name)
        return r

    def click_at(x: float, y: float):
        yield to(x, y)
        yield ("xdo", ["click", "1"])

    def click(selector=None, name=None, within=None):
        r = yield from rect(selector, name, within)
        yield from click_at(r["x"] + r["w"] / 2, r["y"] + r["h"] / 2)

    def drag(frm, dest):
        yield to(*frm)
        yield ("xdo", ["mousedown", "1"])
        for i in range(1, 9):
            t = i / 8
            yield to(frm[0] + (dest[0] - frm[0]) * t, frm[1] + (dest[1] - frm[1]) * t)
            yield ("wait", 30)
        yield ("xdo", ["mouseup", "1"])

    def key(name: str):
        return ("xdo", ["key", name])

    def of(s, kind):
        return [e for e in s["elements"] if e["type"] == kind]

    canvas = yield from rect(".galatsa-canvas")

    def tool(id: str) -> str:
        return f'.galatsa-toolbar button[data-id="{id}"]'

    # A text: the text tool, a click on the canvas, typing; Escape ends it.
    yield from click(tool("galatsa.text/text"))
    yield from click_at(canvas["x"] + 120, canvas["y"] + 80)
    yield from until(lambda s: s["editing"] is not None, "text editing")
    yield ("xdo", ["type", "--delay", "40", "Hello, Galatsa"])
    yield from until(
        lambda s: s["editing"] is not None
        and any("Hello, Galatsa" in e["data"] for e in s["elements"]),
        "typed",
    )
    yield key("Escape")
    yield from until(lambda s: s["editing"] is None, "text editing ended")

    # A rectangle at the bottom right, drawn with the mouse.
    yield from click(tool("galatsa.shape/rect"))
    yield from until(lambda s: s["tool"] == "galatsa.shape/rect", "rectangle tool")
    yield from drag(
        (canvas["x"] + canvas["w"] - 300, canvas["y"] + canvas["h"] - 200),
        (canvas["x"] + canvas["w"] - 80, canvas["y"] + canvas["h"] - 60),
    )
    s = yield from until(lambda s: len(of(s, "galatsa.shape/shape")) == 1, "rectangle")

    # An image from a file: the toolbar's button, and the file chooser.
    files["choose"] = picture
    yield from click(tool("editor/insert-file"))
    s = yield from until(lambda s: len(of(s, "galatsa.image/image")) == 1, "image", 30)
    shape = of(s, "galatsa.shape/shape")[0]["id"]
    image = of(s, "galatsa.image/image")[0]["id"]

    # A path of three slides from the path panel.
    yield from click(name="Slide from the visible area")
    yield from until(lambda s: s["slides"] == 1, "first slide")
    for count, id in [(2, shape), (3, image)]:
        b = yield ("js", BOUNDS % json.dumps(id))
        yield from click_at(b["x"] + b["w"] / 2, b["y"] + b["h"] / 2)
        yield from until(lambda s, id=id: s["selection"] == [id], "selected")
        yield from click(name="More path options")
        yield ("wait", 100)
        yield from click(name="Slides from selected elements")
        yield from until(lambda s, count=count: s["slides"] == count, f"slide {count}")
    before = yield from state()
    assert before["paths"] == [[None, "galatsa.shape/shape", "galatsa.image/image"]], before
    assert any("Hello, Galatsa" in e["data"] for e in of(before, "galatsa.text/text")), before

    # Save as a file: WebKit downloads it.
    yield ("js", "(window.__galatsaMark = window.galatsaDev.editor().doc, 'null')")
    yield from click(tool("editor/save-file"))
    deadline = time.time() + 30
    while True:
        f = yield ("files",)
        if f.get("saved"):
            break
        if f.get("failed") or time.time() > deadline:
            raise AssertionError(f"download: {f}")
        yield ("wait", 100)
    assert f["saved"].endswith(".galatsa"), f
    assert os.path.getsize(f["saved"]) > 0, f

    # Open it again: the toolbar's button, the question about the unsaved
    # work (a download does not count as saved), and the file chooser.
    files["choose"] = f["saved"]
    yield from click(tool("editor/open-file"))
    yield from until(lambda s: len(s["dialog"]) > 0, "dialog")
    yield from click(name="Open without saving", within="dialog[open]")
    after = yield from until(
        lambda s: not s["docMarked"] and len(s["elements"]) == 3 and s["slides"] == 3,
        "opened",
        30,
    )

    def same(s):
        return sorted((e["type"], e["x"], e["y"], e["data"]) for e in s["elements"])

    assert same(after) == same(before), (before, after)
    assert after["paths"] == before["paths"], after
    fill = json.loads(of(after, "galatsa.shape/shape")[0]["data"])["fill"]
    fill = [int(fill[i : i + 2], 16) for i in (1, 3, 5)]

    # Present from the start, with the toolbar's button.
    yield from click(tool("galatsa.routes/present"))

    def at_stop(n):
        return until(
            lambda s: s["presenting"] and s["position"] == n and s["phase"] == "stop",
            f"at slide {n + 1}",
        )

    yield from at_stop(0)
    yield key("Next")
    s = yield from at_stop(1)
    assert s["middle"] == fill, ("the rectangle in the middle", s["middle"], fill)
    shape_view = s["view"]
    yield key("Right")
    s = yield from at_stop(2)
    assert s["middle"] == list(IMAGE_MIDDLE), ("the image in the middle", s["middle"])
    yield key("Prior")
    s = yield from at_stop(1)
    assert s["view"] == shape_view, s

    # A detour: a drag pauses the path; Backspace goes back to the slide.
    stage = yield from rect(".galatsa-player")
    mid = (stage["x"] + stage["w"] / 2, stage["y"] + stage["h"] / 2)
    yield from drag(mid, (mid[0] + 120, mid[1] + 60))
    s = yield from until(
        lambda s: s["phase"] == "roaming" and s["view"] != shape_view, "roaming"
    )
    assert s["position"] == 1, s
    yield key("BackSpace")
    s = yield from at_stop(1)
    assert s["view"] == shape_view, s
    yield key("Next")
    yield from at_stop(2)

    # Escape ends it (in full screen, the first one leaves full screen).
    s = yield from state()
    if s["fullscreen"]:
        yield key("Escape")
        yield from until(lambda s: not s["fullscreen"], "left full screen")
    yield key("Escape")
    s = yield from until(lambda s: not s["presenting"], "presentation ended")
    assert same(s) == same(after), s


def main() -> int:
    server = base.start_server()
    data = tempfile.mkdtemp(prefix="galatsa-webkit-")
    downloads = os.path.join(data, "downloads")
    os.makedirs(downloads)
    picture = os.path.join(data, "picture.png")
    png(picture)
    files: dict = {"choose": None, "saved": None, "failed": None}
    outcome = {"ok": False, "error": None}
    try:
        session = WebKit.NetworkSession.new(os.path.join(data, "data"), os.path.join(data, "cache"))

        def on_download(_session, download) -> None:
            def decide(d, suggested: str) -> bool:
                d.set_destination(os.path.join(downloads, suggested or "saved.galatsa"))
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

        def on_file_chooser(_view, request) -> bool:
            if files["choose"]:
                request.select_files([files["choose"]])
            else:
                request.cancel()
            return True

        view.connect("run-file-chooser", on_file_chooser)
        window = Gtk.Window(title=TITLE)
        window.set_default_size(WIDTH, HEIGHT)
        window.set_child(view)
        window.present()
        steps = scenario(files, picture)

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
