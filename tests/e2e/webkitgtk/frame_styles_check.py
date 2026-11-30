# SPDX-License-Identifier: GPL-3.0-or-later
"""Draws a frame style in WebKitGTK and reads its pixels back.

With real input sent to the X server with xdotool, in the system's WebKitGTK
(the engine of the Linux desktop app): on an empty document with a red
rectangle, the frame tool (F) draws a frame around it, invisible, so its
dashed outline is drawn; the frame is then made a clipping ellipse with a
fill and a thick outline (through the editor's commands, one undo step
each), and the canvas shows the fill in the middle, the outline at the
ellipse's left end inside the frame's box and nothing outside it, the red
rectangle inside the ellipse and cut away in the box's corner; Ctrl+Z
takes the clipping back, and the corner is red again. See
docs/adr/0022-frame-styles.md and tests/e2e/frame-styles-visual.spec.ts.

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \\
        -s "-screen 0 1280x900x24" python3 tests/e2e/webkitgtk/frame_styles_check.py

The port of the web app's Vite server is E2E_WEB_PORT, or 5198; a server
already running there is used.
"""

import os
import sys

# Importing editor_check would otherwise leave a __pycache__ folder here.
sys.dont_write_bytecode = True
import editor_check as base  # noqa: E402

base.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
base.URL = f"http://localhost:{base.PORT}/?scene=empty&lang=en"
base.TITLE = "Galatsa frame styles check"

# Points of root space (one to one on the canvas) whose colours are read: in
# the middle of the frame drawn below (40..360 by 40..300), at the left end of
# its ellipse inside the box (the outline, 8 units wide), just outside the
# box there, in the box's top left corner outside the ellipse (inside the red
# rectangle at 60..180 by 60..150), and in the rectangle inside the ellipse.
POINTS = {
    "middle": (250, 220),
    "edge": (43, 170),
    "outside": (34, 170),
    "corner": (64, 64),
    "inside": (170, 140),
}

# The first probe puts root space one to one on the canvas and makes the red
# rectangle. Once there is a frame that was not styled, it styles it: a
# clipping ellipse with a fill and an outline, five commands. Every probe
# reports the frames, the undo steps, the frame's data and the colours at
# the points.
base.PROBE = (
    """
(() => {
  const POINTS = """
    + repr(POINTS).replace("(", "[").replace(")", "]").replace("'", '"')
    + """;
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  if (!window.frameStylesCheck) {
    const { width, height } = editor.screen;
    editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
    const red = editor.run("galatsa.shape/insert", {
      kind: "rect", x: 60, y: 60, w: 120, h: 90,
      style: { fill: "#dc2626", stroke: null },
    }).value;
    editor.services.selection.set([]);
    window.frameStylesCheck = { red, styled: false };
  }
  const live = editor.live;
  const frames = [...live.ids()].filter(
    (id) => !live.isGone(id) && live.get(id).type === "core/frame");
  const check = window.frameStylesCheck;
  if (frames.length === 1 && !check.styled) {
    check.styled = true;
    const set = (key, value) =>
      editor.run("galatsa.basics/set-frame", { ids: frames, key, value }).ok;
    check.set = [
      set("style", "ellipse"),
      set("fill", "#fef3c7"),
      set("stroke", "#1e3a8a"),
      set("strokeWidth", 8),
      set("clip", true),
    ];
    // No handles over the points read.
    editor.services.selection.set([]);
  }
  const canvas = document.querySelector(".galatsa-canvas canvas");
  const rect = document.querySelector(".galatsa-canvas").getBoundingClientRect();
  const ratio = canvas.width / canvas.getBoundingClientRect().width;
  const ctx = canvas.getContext("2d");
  const colours = {};
  for (const [name, [x, y]] of Object.entries(POINTS)) {
    const [r, g, b] = ctx.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data;
    colours[name] = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
  }
  const data = frames.length === 1
    ? editor.doc.getMap("elements").get(frames[0]).get("data").toJSON() : null;
  return JSON.stringify({
    frames, data, colours, set: check.set || null,
    parent: live.logicalParentOf(check.red),
    steps: editor.undo.undoStack.length,
    tool: editor.tools.current,
    canvas: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
  });
})()
"""
)


def near(colour: str, want: str, tolerance: int = 24) -> bool:
    a = [int(colour[i : i + 2], 16) for i in (1, 3, 5)]
    b = [int(want[i : i + 2], 16) for i in (1, 3, 5)]
    return all(abs(x - y) <= tolerance for x, y in zip(a, b))


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)
    ox, oy = state["canvas"]["x"], state["canvas"]["y"]
    # Empty canvas, outside the frame drawn below, above the zoom controls.
    free = (state["canvas"]["w"] - 30, state["canvas"]["h"] - 80)
    assert free[0] > 380 and free[1] > 320, state

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(ox + x)), str(round(oy + y))])

    # Focus the canvas with a click on empty canvas; F picks the frame tool,
    # and a drag draws the frame around the red rectangle.
    yield at(*free)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield ("xdo", ["key", "f"])
    yield ("wait", 200)
    state = yield ("probe",)
    assert state["tool"] == "galatsa.select/frame", state
    start = state["steps"]
    yield at(40, 40)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 9):
        t = i / 8
        yield at(40 + 320 * t, 40 + 260 * t)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 300)

    # The probe that finds the frame styles it; the next one sees it drawn.
    state = yield ("probe",)
    assert len(state["frames"]) == 1 and state["parent"] == state["frames"][0], state
    assert state["set"] == [True] * 5 and state["steps"] == start + 6, state
    assert state["data"]["style"] == "ellipse" and state["data"]["clip"] is True, state
    yield ("wait", 300)
    state = yield ("probe",)
    c = state["colours"]
    assert near(c["middle"], "#fef3c7"), state
    assert near(c["edge"], "#1e3a8a"), state
    assert near(c["outside"], "#ffffff"), state
    assert near(c["corner"], "#ffffff"), state
    assert near(c["inside"], "#dc2626"), state

    # Ctrl+Z takes the clipping back: the rectangle shows in the corner again.
    yield ("xdo", ["key", "ctrl+z"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["data"]["clip"] is False and state["steps"] == start + 5, state
    assert near(state["colours"]["corner"], "#dc2626"), state
    assert near(state["colours"]["middle"], "#fef3c7"), state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
