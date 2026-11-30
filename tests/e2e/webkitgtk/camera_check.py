# SPDX-License-Identifier: GPL-3.0-or-later
"""Checks the editor's camera in WebKitGTK, with real input.

The steps of tests/e2e/camera.spec.ts that real mouse and keyboard input can
take in the system's WebKitGTK (the engine of the Linux desktop app): with
the setting "Navigation" at "Mouse" (the default) the wheel zooms about the
pointer, whose point stays within a pixel, with Ctrl and without; Ctrl and +,
Ctrl and =, Ctrl and - and Ctrl+0 zoom; a drag on empty canvas, the middle
button and Space with a drag move the canvas; Shift and a drag select; with
"Trackpad" (the switch at the canvas's corner) the wheel scrolls the canvas
and Ctrl with the wheel zooms; Shift+1 shows everything. Mouse and keys are
sent to the X server with xdotool (XTEST).
Touch cannot be sent that way and is left to the browser tests.

Runs with the window and helpers of editor_check.py; see there for what it
needs. From the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \\
        python3 tests/e2e/webkitgtk/camera_check.py

The port of the web app's Vite server is E2E_WEB_PORT, or 5198; a server
already listening there is used as it is.
"""

import math
import os
import sys
import time

# Importing editor_check would leave a bytecode cache in the repository.
sys.dont_write_bytecode = True

import editor_check as check  # noqa: E402

check.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
check.URL = f"http://localhost:{check.PORT}/?lang=en&fresh&scene=empty"
check.TITLE = "Galatsa camera check"
check.PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const rect = document.querySelector(".galatsa-canvas").getBoundingClientRect();
  const button = (choice) => {
    const r = document.querySelector(`[data-navigation="${choice}"]`).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  return JSON.stringify({
    mouse: button("mouse"),
    trackpad: button("trackpad"),

    camera: editor.camera,
    projection: editor.projection(null),
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    selection: [...editor.selection],
    shapes: [...editor.live.ids()].filter((id) => !editor.live.isGone(id)).length,
    shape: (() => {
      const id = [...editor.live.ids()].find((id) => !editor.live.isGone(id));
      return id === undefined ? null : editor.renderer.screenBounds(id);
    })(),
  });
})()
"""


def scenario():
    state = None
    deadline = time.time() + 90
    while state is None:
        if time.time() > deadline:
            raise AssertionError("the editor did not start")
        yield ("wait", 250)
        state = yield ("probe",)
    window = check.xdo("search", "--name", check.TITLE).split()[0]
    check.xdo("windowfocus", window)
    # The window's real size: without a window manager it can be the size of
    # the X screen rather than the size asked for.
    W, H = state["width"], state["height"]

    L, T = state["left"], state["top"]

    def page(x: float, y: float):
        """A point of the page, in the window."""
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(y))])

    def at(x: float, y: float):
        """A point of the canvas (CSS pixels from its corner): the toolbar and
        the properties panel take the window's top and left."""
        return page(L + x, T + y)

    def on(_state, x: float, y: float):
        return at(x, y)

    def key(keys: str):
        return ("xdo", ["key", keys])

    # Focus the canvas, and draw a rectangle to look at.
    yield at(W * 0.1, H * 0.1)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield key("r")
    yield ("wait", 200)
    yield at(W * 0.45, H * 0.45)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 6):
        yield at(W * (0.45 + 0.02 * i), H * (0.45 + 0.02 * i))
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["shapes"] == 1, state

    # The wheel zooms about the pointer, without Ctrl and with it; its point
    # stays within a pixel.
    # Whole pixels: the pointer can only be there.
    px, py = round(W * 0.7), round(H * 0.3)
    yield at(px, py)
    yield ("wait", 100)
    state = yield ("probe",)
    p = state["projection"]
    local = (px, py)
    target = ((local[0] - p["ox"]) / p["scale"], (local[1] - p["oy"]) / p["scale"])

    def stays(state, what):
        p = state["projection"]
        seen = (target[0] * p["scale"] + p["ox"], target[1] * p["scale"] + p["oy"])
        assert math.hypot(seen[0] - local[0], seen[1] - local[1]) < 1, (what, local, seen)

    for _ in range(6):
        yield ("xdo", ["click", "4"])
        yield ("wait", 40)
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["camera"]["zoom"] > 2, ("wheel", state)
    stays(state, "wheel")
    zoomed = state["camera"]["zoom"]
    yield ("xdo", ["keydown", "ctrl"])
    for _ in range(6):
        yield ("xdo", ["click", "4"])
        yield ("wait", 40)
    yield ("xdo", ["keyup", "ctrl"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["camera"]["zoom"] > zoomed * 2, ("ctrl+wheel", state)
    stays(state, "ctrl+wheel")

    # The keyboard: actual size, then in and out.
    for keys, zoom in [
        ("ctrl+0", 1),
        ("ctrl+plus", 2),
        ("ctrl+equal", 4),
        ("ctrl+minus", 2),
        ("ctrl+0", 1),
    ]:
        yield key(keys)
        yield ("wait", 200)
        state = yield ("probe",)
        assert state["camera"]["zoom"] == zoom, (keys, state)

    # A drag on empty canvas moves the canvas; the selection stays.
    before = state["camera"]
    selected = state["selection"]
    # Away from the rectangle.
    s = state["shape"]
    ex = W * (0.15 if s["x"] + s["w"] / 2 > W / 2 else 0.75)
    ey = H * (0.2 if s["y"] + s["h"] / 2 > H / 2 else 0.7)
    yield on(state, ex, ey)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 5):
        yield on(state, ex + 10 * i, ey + 5 * i)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 200)
    state = yield ("probe",)
    assert abs(state["camera"]["cx"] - (before["cx"] - 40)) < 0.01, ("drag", before, state)
    assert abs(state["camera"]["cy"] - (before["cy"] - 20)) < 0.01, ("drag", before, state)
    assert state["selection"] == selected, ("drag", selected, state)

    # A click on empty canvas clears the selection; Shift and a drag across
    # the rectangle select it.
    yield on(state, 20, 20)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    state = yield ("probe",)
    assert state["selection"] == [], ("click", state)
    before = state["camera"]
    s = state["shape"]
    yield ("xdo", ["keydown", "shift"])
    yield on(state, s["x"] - 30, s["y"] - 30)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 6):
        yield on(state, s["x"] - 30 + (s["w"] + 60) * i / 5, s["y"] - 30 + (s["h"] + 60) * i / 5)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("xdo", ["keyup", "shift"])
    yield ("wait", 200)
    state = yield ("probe",)
    assert len(state["selection"]) == 1, ("shift+drag", state)
    assert state["camera"] == before, ("shift+drag", before, state)

    # The middle button drags the canvas.
    before = state["camera"]
    yield at(W * 0.2, H * 0.8)
    yield ("xdo", ["mousedown", "2"])
    for i in range(1, 5):
        yield at(W * 0.2 + 10 * i, H * 0.8 - 5 * i)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "2"])
    yield ("wait", 200)
    state = yield ("probe",)
    assert abs(state["camera"]["cx"] - (before["cx"] - 40)) < 0.01, ("middle", before, state)
    assert abs(state["camera"]["cy"] - (before["cy"] + 20)) < 0.01, ("middle", before, state)

    # Space and a drag move the canvas instead of using the tool.
    before = state["camera"]
    selected = state["selection"]
    yield ("xdo", ["keydown", "space"])
    yield ("wait", 100)
    yield at(W * 0.5, H * 0.5)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 5):
        yield at(W * 0.5 - 15 * i, H * 0.5 + 5 * i)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("xdo", ["keyup", "space"])
    yield ("wait", 200)
    state = yield ("probe",)
    assert abs(state["camera"]["cx"] - (before["cx"] + 60)) < 0.01, ("space", before, state)
    assert state["selection"] == selected, ("space", selected, state)

    # With the setting "Trackpad" the wheel scrolls the canvas, and Ctrl with
    # the wheel zooms.
    yield page(state["trackpad"]["x"], state["trackpad"]["y"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield at(W * 0.5, H * 0.5)
    yield ("wait", 100)
    state = yield ("probe",)
    before = state["camera"]
    yield ("xdo", ["click", "5"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["camera"]["cy"] > before["cy"], ("trackpad wheel", before, state)
    assert state["camera"]["zoom"] == before["zoom"], ("trackpad wheel", before, state)
    before = state["camera"]
    yield ("xdo", ["keydown", "ctrl"])
    yield ("xdo", ["click", "4"])
    yield ("xdo", ["keyup", "ctrl"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["camera"]["zoom"] > before["zoom"], ("trackpad ctrl+wheel", before, state)
    # Back to "Mouse", and the canvas takes the keys again.
    yield page(state["mouse"]["x"], state["mouse"]["y"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield on(state, 20, 20)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)

    # Shift+1 shows everything: the rectangle fills the view.


    yield key("shift+1")
    yield ("wait", 200)
    state = yield ("probe",)
    assert state["camera"]["zoom"] > 3, ("shift+1", state)


check.scenario = scenario

if __name__ == "__main__":
    sys.exit(check.main())
