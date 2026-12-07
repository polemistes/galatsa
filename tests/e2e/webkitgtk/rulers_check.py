# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs the rulers and the user's own guides of the development page in WebKitGTK.

Steps from tests/e2e/rulers.spec.ts, with real input sent to the X server
with xdotool, in the system's WebKitGTK (the engine of the Linux desktop
app): in advanced mode the rulers stand over the canvas's top and left
edges; a press on the top ruler dragged down onto the canvas makes a
horizontal guide on the canvas, as one undo step that Ctrl+Z takes back and
Ctrl+Shift+Z brings again; the guide dragged further down is moved, as one
more step, and dragged back onto its ruler it is removed. See
docs/adr/0060-rulers-guides-and-grid.md.

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1920x1080x24" \\
        python3 tests/e2e/webkitgtk/rulers_check.py

The port of the web app's Vite server is E2E_WEB_PORT, or 5198; a server
already running there is used.
"""

import os
import sys

# Importing editor_check would otherwise leave a __pycache__ folder here.
sys.dont_write_bytecode = True
import editor_check as base  # noqa: E402

base.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
base.URL = f"http://localhost:{base.PORT}/?scene=empty&lang=en&mode=advanced"
base.TITLE = "Galatsa rulers check"

# The first probe puts root space one to one on the canvas; every probe
# reports the guides on the canvas, the undo steps and the rulers.
base.PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  if (!window.__rulersCheck) {
    window.__rulersCheck = true;
    const { width, height } = editor.screen;
    editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  }
  const settings = editor.doc.getMap("settings").toJSON();
  const guides = Object.entries(settings)
    .filter(([key]) => key.startsWith("core.guides."))
    .map(([, value]) => value);
  const canvas = document.querySelector(".galatsa-canvas");
  const rect = canvas.getBoundingClientRect();
  const ruler = (side) => {
    const r = document.querySelector(`.galatsa-canvas canvas[data-ruler="${side}"]`);
    return r && r.style.display !== "none" ? [r.clientWidth, r.clientHeight] : null;
  };
  return JSON.stringify({
    guides,
    steps: editor.undo.undoStack.length,
    top: ruler("top"),
    left: ruler("left"),
    canvas: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
  });
})()
"""


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)
    assert state["guides"] == [], state
    assert state["top"] is not None and state["top"][1] == 20, state
    assert state["left"] is not None and state["left"][0] == 20, state
    start = state["steps"]
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)
    ox, oy = state["canvas"]["x"], state["canvas"]["y"]
    WIDTH, HEIGHT = state["canvas"]["w"], state["canvas"]["h"]

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(ox + x)), str(round(oy + y))])

    def drag(a, b):
        yield at(*a)
        yield ("xdo", ["mousedown", "1"])
        for i in range(1, 9):
            yield at(a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8)
            yield ("wait", 30)
        yield ("xdo", ["mouseup", "1"])
        yield ("wait", 300)

    x = round(WIDTH * 0.6)
    # Focus the canvas.
    yield at(WIDTH * 0.9, HEIGHT * 0.9)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    # Out of the top ruler, down to y = 200 (on the ruler's small ticks).
    yield from drag((x, 10), (x, 201))
    state = yield ("probe",)
    assert state["guides"] == [{"axis": "y", "at": 200}], state
    assert state["steps"] == start + 1, state
    for keys, count in [("ctrl+z", 0), ("ctrl+shift+z", 1)]:
        yield ("xdo", ["key", keys])
        yield ("wait", 300)
        state = yield ("probe",)
        assert len(state["guides"]) == count, (keys, state)
    # Moved down to 260, one more step.
    yield from drag((x, 200), (x, 260))
    state = yield ("probe",)
    assert state["guides"] == [{"axis": "y", "at": 260}], state
    assert state["steps"] == start + 2, state
    # Back onto its ruler: removed.
    yield from drag((x, 260), (x, 8))
    state = yield ("probe",)
    assert state["guides"] == [], state
    assert state["steps"] == start + 3, state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
