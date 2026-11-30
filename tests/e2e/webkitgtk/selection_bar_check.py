# SPDX-License-Identifier: GPL-3.0-or-later
"""Small things around the selection in WebKitGTK, with real input.

The steps of tests/e2e/selection-bar.spec.ts in the system's WebKitGTK (the
engine of the Linux desktop app), where Playwright's WebKit cannot run: a
double click on empty canvas starts a new text there, taken back when left
empty; a right click on empty canvas opens the canvas's menu; a click on a
locked element shows a padlock, and a click on the padlock unlocks it; the
toolbar over the selection stands above the handles, and its Delete button
deletes the selection, taken back by Ctrl+Z. Mouse and keys are sent to the X
server with xdotool (XTEST), so they reach WebKit the way a user's input does.

Needs python-gobject, WebKitGTK 6.0, xdotool and a display; run it without a
visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1280x900x24" \\
        python3 tests/e2e/webkitgtk/selection_bar_check.py

It starts the web app's Vite server on port 5198 (or E2E_WEB_PORT) itself,
unless one is running there.
Exit code 0 when every step passes.
"""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import GLib, Gtk, WebKit  # noqa: E402

PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
URL = f"http://localhost:{PORT}/?lang=en&scene=empty"
TITLE = "Galatsa selection bar check"
# Wide enough that the canvas, between the path panel and the properties,
# holds both rectangles.
WIDTH, HEIGHT = 1280, 800
TIMEOUT_S = 180

# Puts root space one to one on the canvas, and makes two rectangles: A
# (locked) and B.
SETUP = """
(() => {
  const editor = window.galatsaDev.editor();
  const { width, height } = editor.screen;
  editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  const rect = (x, y, w, h) =>
    editor.run("galatsa.shape/insert", { kind: "rect", x, y, w, h }).value;
  const a = rect(100, 100, 200, 100);
  const b = rect(500, 300, 150, 100);
  editor.run("galatsa.basics/lock", { ids: [a] });
  editor.services.selection.set([]);
  return JSON.stringify({ a, b });
})()
"""

PROBE = """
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
  const of = (type) => ids.filter((id) => live.get(id).type === type);
  const canvas = document.querySelector(".galatsa-canvas").getBoundingClientRect();
  const local = (r) => r && { x: r.x - canvas.x, y: r.y - canvas.y, w: r.width, h: r.height };
  const bar = document.querySelector(".galatsa-selection-toolbar");
  const shown = bar && getComputedStyle(bar).visibility !== "hidden";
  const del = bar && bar.querySelector('[data-id="galatsa.basics/delete"]');
  const menu = document.querySelector(".galatsa-context-menu");
  return JSON.stringify({
    shapes: of("galatsa.shape/shape"),
    texts: of("galatsa.text/text").length,
    editing: editor.services.text.current() ? editor.services.text.current().id : null,
    selection: [...editor.selection],
    locked: ids.filter((id) => live.get(id).locked === true),
    menu: menu ? [...menu.querySelectorAll("button")].map((b) => b.textContent) : null,
    bar: shown ? local(bar.getBoundingClientRect()) : null,
    del: shown && del ? local(del.getBoundingClientRect()) : null,
    canvas: { x: canvas.x, y: canvas.y },
    pointer: window.__galatsaPointer,
  });
})()
"""


def port_open() -> bool:
    try:
        socket.create_connection(("localhost", PORT), timeout=0.2).close()
        return True
    except OSError:
        return False


def start_server():
    if port_open():
        return None
    server = subprocess.Popen(
        ["pnpm", "--filter", "@galatsa/web", "exec", "vite", "--port", str(PORT), "--strictPort"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 60
    while not port_open():
        if time.time() > deadline or server.poll() is not None:
            server.kill()
            raise SystemExit("the web app's server did not start")
        time.sleep(0.2)
    return server


def xdo(*args: str) -> str:
    return subprocess.run(["xdotool", *args], check=True, capture_output=True, text=True).stdout


def scenario():
    """The steps. Yields ("probe",), ("js", code), ("wait", ms) and ("xdo", args)."""
    state = None
    deadline = time.time() + 90
    while state is None:
        if time.time() > deadline:
            raise AssertionError("the editor did not start")
        yield ("wait", 250)
        state = yield ("probe",)
    made = yield ("js", SETUP)
    a, b = made["a"], made["b"]
    window = xdo("search", "--name", TITLE).split()[0]
    # No window manager under Xvfb: give the window the keyboard focus directly.
    xdo("windowfocus", window)

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(y))])

    # Where the canvas is in the window: the page reports the pointer.
    yield at(WIDTH * 0.5, HEIGHT * 0.5)
    yield ("wait", 100)
    yield at(WIDTH * 0.5 + 1, HEIGHT * 0.5)
    yield ("wait", 100)
    state = yield ("probe",)
    pointer = state["pointer"]
    assert pointer["x"] is not None, state
    dx = WIDTH * 0.5 + 1 - (pointer["x"] - state["canvas"]["x"])
    dy = HEIGHT * 0.5 - (pointer["y"] - state["canvas"]["y"])

    def on_canvas(x: float, y: float):
        return at(x + dx, y + dy)

    def click(x: float, y: float, button: str = "1"):
        yield on_canvas(x, y)
        yield ("xdo", ["click", button])
        yield ("wait", 300)

    # A double click on empty canvas starts a text there; Escape with nothing
    # typed takes it back.
    yield on_canvas(200, 500)
    yield ("xdo", ["click", "--repeat", "2", "--delay", "80", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["texts"] == 1 and state["editing"] is not None, ("double click", state)
    yield ("xdo", ["key", "Escape"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["texts"] == 0 and state["editing"] is None, ("empty text", state)

    # A right click on empty canvas opens the canvas's menu; Escape closes it.
    yield from click(450, 150, "3")
    state = yield ("probe",)
    assert state["menu"] is not None and "New frame here" in state["menu"], ("menu", state)
    yield ("xdo", ["key", "Escape"])
    yield ("wait", 200)
    state = yield ("probe",)
    assert state["menu"] is None, ("menu closed", state)

    # A click on the locked rectangle shows the padlock beyond its upper right
    # corner; a click there unlocks it and selects it.
    yield from click(200, 150)
    state = yield ("probe",)
    assert a in state["locked"] and state["selection"] == [], ("locked click", state)
    yield ("wait", 400)
    yield from click(300 + 20, 100 - 20)
    state = yield ("probe",)
    assert a not in state["locked"] and state["selection"] == [a], ("padlock", state)

    # The toolbar over B stands above its handles (the rotation handle 24 px
    # above the box, with a reach of 7); its Delete button deletes B.
    yield from click(575, 350)
    state = yield ("probe",)
    assert state["selection"] == [b] and state["bar"] is not None, ("bar", state)
    bar = state["bar"]
    assert bar["y"] + bar["h"] <= 300 - 24 - 7, ("bar above the handles", state)
    d = state["del"]
    yield from click(d["x"] + d["w"] / 2, d["y"] + d["h"] / 2)
    state = yield ("probe",)
    assert b not in state["shapes"], ("delete", state)
    yield ("xdo", ["key", "ctrl+z"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert b in state["shapes"], ("undo delete", state)


def main() -> int:
    server = start_server()
    data = tempfile.mkdtemp(prefix="galatsa-webkit-")
    outcome = {"ok": False, "error": None}
    try:
        session = WebKit.NetworkSession.new(os.path.join(data, "data"), os.path.join(data, "cache"))
        Gtk.init()
        loop = GLib.MainLoop()
        view = WebKit.WebView(network_session=session)
        window = Gtk.Window(title=TITLE)
        window.set_default_size(WIDTH, HEIGHT)
        window.set_child(view)
        window.present()
        steps = scenario()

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
            elif kind == "xdo":
                try:
                    xdo(*step[1])
                except subprocess.CalledProcessError as error:
                    outcome["error"] = f"failed: xdotool {step[1]}: {error.stderr}"
                    loop.quit()
                    return
                GLib.timeout_add(20, lambda: (advance(), False)[1])
            else:
                code = PROBE if kind == "probe" else step[1]

                def done(source, result) -> None:
                    try:
                        value = source.evaluate_javascript_finish(result)
                        advance(json.loads(value.to_string()))
                    except GLib.Error as error:
                        outcome["error"] = f"failed: {error.message}"
                        loop.quit()

                view.evaluate_javascript(code, -1, None, None, None, done)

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
