# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs drawing by hand on the development page in WebKitGTK.

Steps from tests/e2e/freehand.spec.ts, with real mouse input sent to the X
server with xdotool, in the system's WebKitGTK (the engine of the Linux
desktop app): the pen, by its key N, draws a stroke with the mouse, as one
undo step, in one width, and stays the tool; a pen on a tablet (pointer
events of type "pen" with a pressure, sent by the page, since xdotool has
no pen) draws with its pressure; a finger then moves the canvas and draws
nothing; the eraser, by its key X, removes what a drag down touches as one
undo step that Ctrl+Z takes back; the panel "Drawing" is shown while a
drawing tool is the tool. See docs/adr/0062-freehand.md.

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1920x1080x24" \\
        python3 tests/e2e/webkitgtk/freehand_check.py

The port of the web app's Vite server is E2E_WEB_PORT, or 5198; a server
already running there is used.
"""

import json
import os
import sys

# Importing editor_check would otherwise leave a __pycache__ folder here.
sys.dont_write_bytecode = True
import editor_check as base  # noqa: E402

base.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
base.URL = f"http://localhost:{base.PORT}/?scene=empty&lang=en"
base.TITLE = "Galatsa freehand check"

# Every probe reports the strokes (their widths and pressures), the undo
# steps, the tool, the camera and whether the panel "Drawing" is shown.
PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const elements = editor.doc.getMap("elements");
  const strokes = [...editor.live.ids()]
    .filter((id) => !editor.live.isGone(id) && editor.live.get(id).type === "galatsa.freehand/stroke")
    .map((id) => {
      const data = elements.get(id).toJSON().data;
      return { width: data.width, pressures: data.points.filter((_, i) => i % 3 === 2) };
    });
  const panel = document.querySelector('[data-panel="galatsa.freehand/drawing"]');
  const canvas = document.querySelector(".galatsa-canvas");
  const rect = canvas.getBoundingClientRect();
  const { cx, cy, zoom } = editor.camera;
  return JSON.stringify({
    strokes,
    steps: editor.undo.undoStack.length,
    tool: editor.tools.current,
    camera: { cx, cy, zoom },
    panel: Boolean(panel && panel.offsetParent !== null),
    canvas: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
  });
})()
"""


def pointer_stroke(kind: str, points) -> str:
    """A script that sends pointer events of a pen or a finger along points of the canvas, then probes."""
    return (
        """
(() => {
  const [pointerType, list] = %s;
  const surface = document.querySelector(".galatsa-canvas");
  const rect = surface.getBoundingClientRect();
  const send = (kind, [x, y, pressure], buttons) =>
    surface.dispatchEvent(new PointerEvent(kind, {
      pointerId: pointerType === "pen" ? 21 : 22,
      pointerType,
      isPrimary: true,
      pressure,
      clientX: rect.left + x,
      clientY: rect.top + y,
      button: kind === "pointermove" ? -1 : 0,
      buttons,
      bubbles: true,
      cancelable: true,
    }));
  send("pointerdown", list[0], 1);
  for (const p of list.slice(1)) send("pointermove", p, 1);
  send("pointerup", list[list.length - 1], 0);
})();
"""
        % json.dumps([kind, points])
        + PROBE
    )


base.PROBE = PROBE


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)
    assert state["strokes"] == [], state
    start = state["steps"]
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)
    ox, oy = state["canvas"]["x"], state["canvas"]["y"]
    WIDTH, HEIGHT = state["canvas"]["w"], state["canvas"]["h"]

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(ox + x)), str(round(oy + y))])

    def drag(points):
        yield at(*points[0])
        yield ("xdo", ["mousedown", "1"])
        for p in points[1:]:
            yield at(*p)
            yield ("wait", 20)
        yield ("xdo", ["mouseup", "1"])
        yield ("wait", 300)

    # Focus the canvas, then the pen by its key.
    yield at(WIDTH * 0.9, HEIGHT * 0.9)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield ("xdo", ["key", "n"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["tool"] == "galatsa.freehand/pen", state
    assert state["panel"], state

    # A wave with the mouse: one stroke, one step, one width, still the pen.
    yield from drag(
        [(WIDTH * (0.2 + 0.03 * i), 150 + (30 if i % 4 < 2 else -30) * (i % 2)) for i in range(20)]
    )
    state = yield ("probe",)
    assert len(state["strokes"]) == 1, state
    assert state["steps"] == start + 1, state
    assert state["tool"] == "galatsa.freehand/pen", state
    assert set(state["strokes"][0]["pressures"]) == {0.5}, state

    # A pen on a tablet: its pressure counts.
    base.PROBE = pointer_stroke(
        "pen",
        [[WIDTH * (0.2 + 0.02 * i), 300 + (i % 5) * 6, 0.1 + 0.8 * i / 24] for i in range(25)],
    )
    yield ("wait", 50)
    state = yield ("probe",)
    base.PROBE = PROBE
    yield ("wait", 300)
    state = yield ("probe",)
    assert len(state["strokes"]) == 2, state
    assert any(len(set(s["pressures"])) > 3 for s in state["strokes"]), state

    # A finger, now that a pen has been seen, moves the canvas.
    before = state["camera"]
    base.PROBE = pointer_stroke(
        "touch", [[WIDTH * 0.5, 200, 0.5], [WIDTH * 0.5 + 40, 230, 0.5], [WIDTH * 0.5 + 80, 260, 0.5]]
    )
    state = yield ("probe",)
    base.PROBE = PROBE
    yield ("wait", 300)
    state = yield ("probe",)
    assert len(state["strokes"]) == 2, state
    assert state["camera"]["cx"] != before["cx"], (before, state)
    steps = state["steps"]

    # The eraser by its key: one drag down across both, one step.
    yield ("xdo", ["key", "x"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["tool"] == "galatsa.freehand/eraser", state
    assert state["panel"], state
    yield from drag([(WIDTH * 0.3, 40 + (HEIGHT - 60) * i / 30) for i in range(31)])
    state = yield ("probe",)
    assert len(state["strokes"]) < 2, state
    assert state["steps"] == steps + 1, state
    yield ("xdo", ["key", "ctrl+z"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert len(state["strokes"]) == 2, state

    # Another tool hides the panel.
    yield ("xdo", ["key", "v"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert not state["panel"], state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
