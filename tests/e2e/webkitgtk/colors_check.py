# SPDX-License-Identifier: GPL-3.0-or-later
"""Colours and the canvas's background in WebKitGTK, with real input.

Steps of tests/e2e/colors.spec.ts in the system's WebKitGTK (the engine of the
Linux desktop app), where Playwright's WebKit cannot run: a straight gradient
as the canvas's background, dark at the top and light at the bottom, drawn the
same at a zoom of 2^-20 and 2^20; a round gradient as a shape's fill, light in
the middle and dark at the edge, and right at a zoom of 2^30; the program's colour picker opened from the
toolbar over the selection with a click, and a palette colour chosen with a
click as one undo step; and an element used as a background, which a click
does not select and a drag on moves the canvas. Mouse and keys are sent to the
X server with xdotool (XTEST), so they reach WebKit the way a user's input does.

It uses the window, server and event loop of selection_bar_check.py. Run it
without a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1280x900x24" \\
        python3 tests/e2e/webkitgtk/colors_check.py

The port of the web app's Vite server is E2E_WEB_PORT, or 5198; a server
already running there is used. Exit code 0 when every step passes.
"""

import os
import sys

# Importing selection_bar_check would otherwise leave a __pycache__ folder here.
sys.dont_write_bytecode = True
import selection_bar_check as base  # noqa: E402

base.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
base.URL = f"http://localhost:{base.PORT}/?lang=en&scene=empty"
base.TITLE = "Galatsa colours check"

# Root space one to one on the canvas; a rectangle A, an ellipse B with a
# round gradient, and the canvas's background a straight gradient downwards.
SETUP = """
(() => {
  const editor = window.galatsaDev.editor();
  const { width, height } = editor.screen;
  editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  const a = editor.run("galatsa.shape/insert",
    { kind: "rect", x: 100, y: 100, w: 200, h: 120 }).value;
  const b = editor.run("galatsa.shape/insert", {
    kind: "ellipse", x: 400, y: 100, w: 200, h: 200,
    style: { fill: { kind: "radial", from: "#ffffff", to: "#000000" }, stroke: null },
  }).value;
  editor.run("editor.canvas/set-background",
    { fill: { kind: "linear", from: "#000000", to: "#ffffff", angle: 180 } });
  editor.services.selection.set([]);
  editor.invalidate();
  return JSON.stringify({ a, b });
})()
"""

base.PROBE = """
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
  const surface = document.querySelector(".galatsa-canvas").getBoundingClientRect();
  const canvas = document.querySelector(".galatsa-canvas canvas");
  const ratio = canvas.width / canvas.clientWidth;
  const px = (x, y) => [...canvas.getContext("2d")
    .getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data].slice(0, 3);
  const bar = document.querySelector(".galatsa-selection-toolbar");
  const colour = bar && bar.querySelector('[data-id="color"]');
  const panel = document.querySelector(".galatsa-color-panel");
  const red = panel && panel.querySelector('[data-palette="6"]');
  const local = (r) => r && { x: r.x - surface.x, y: r.y - surface.y, w: r.width, h: r.height };
  const data = (id) => {
    const map = editor.doc.getMap("elements").get(id);
    return map ? map.get("data").toJSON() : null;
  };
  return JSON.stringify({
    selection: [...editor.selection],
    steps: editor.undo.undoStack.length,
    camera: { cx: editor.camera.cx, cy: editor.camera.cy },
    canvas: { x: surface.x, y: surface.y, w: surface.width, h: surface.height },
    pointer: window.__galatsaPointer,
    top: px(surface.width / 2, 2),
    bottom: px(surface.width / 2, surface.height - 3),
    middle: px(500, 200),
    edge: px(500, 103),
    colour: colour ? local(colour.getBoundingClientRect()) : null,
    red: red ? local(red.getBoundingClientRect()) : null,
    fills: Object.fromEntries(
      [...editor.live.ids()].map((id) => [id, data(id) && data(id).fill])),
  });
})()
"""

# The canvas as an image, at two zooms far apart: the background is the same.
ZOOMS = """
(() => {
  const editor = window.galatsaDev.editor();
  const canvas = document.querySelector(".galatsa-canvas canvas");
  const at = (zoom, x) => {
    editor.services.camera.set({ space: null, cx: x, cy: -x, zoom });
    editor.renderer.render();
    return canvas.toDataURL("image/png");
  };
  const far = at(2 ** -20, 1e9);
  const near = at(2 ** 20, -3e4);
  const { width, height } = editor.screen;
  editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  editor.renderer.render();
  return JSON.stringify({ same: far === near, length: far.length });
})()
"""

# The round gradient at a zoom of 2^30, 50 units right of its centre: a
# share 50 / (100 * sqrt 2) of the way from white to black in the middle.
DEEP = """
(() => {
  const editor = window.galatsaDev.editor();
  const canvas = document.querySelector(".galatsa-canvas canvas");
  editor.services.camera.set({ space: null, cx: 550, cy: 200, zoom: 2 ** 30 });
  editor.renderer.render();
  const d = canvas.getContext("2d")
    .getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
  const { width, height } = editor.screen;
  editor.services.camera.set({ space: null, cx: width / 2, cy: height / 2, zoom: 1 });
  editor.renderer.render();
  return JSON.stringify([d[0], d[1], d[2]]);
})()
"""

# Marks A as a background, as "Use as background" does for an image.
MARK = """
(() => {
  const editor = window.galatsaDev.editor();
  const id = %s;
  editor.doc.transact(() => {
    const element = editor.doc.getMap("elements").get(id);
    element.get("ext").set("core.background", true);
  });
  return JSON.stringify(true);
})()
"""


def close(a, b, within=24):
    return all(abs(x - y) <= within for x, y in zip(a, b))


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)
    made = yield ("js", SETUP)
    a, b = made["a"], made["b"]
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(y))])

    # Where the canvas is in the window: the page reports the pointer.
    yield at(base.WIDTH * 0.5, base.HEIGHT * 0.5)
    yield ("wait", 100)
    yield at(base.WIDTH * 0.5 + 1, base.HEIGHT * 0.5)
    yield ("wait", 300)
    state = yield ("probe",)
    pointer = state["pointer"]
    assert pointer["x"] is not None, state
    dx = base.WIDTH * 0.5 + 1 - (pointer["x"] - state["canvas"]["x"])
    dy = base.HEIGHT * 0.5 - (pointer["y"] - state["canvas"]["y"])

    def on_canvas(x: float, y: float):
        return at(x + dx, y + dy)

    def click(x: float, y: float):
        yield on_canvas(x, y)
        yield ("xdo", ["click", "1"])
        yield ("wait", 300)

    # The background: dark at the top, light at the bottom, over the whole canvas.
    assert close(state["top"], [0, 0, 0]), ("top", state)
    assert close(state["bottom"], [255, 255, 255]), ("bottom", state)
    # The round gradient: light in the middle, dark near the edge.
    assert close(state["middle"], [255, 255, 255], 8), ("middle", state)
    assert max(state["edge"]) < 120, ("edge", state)
    zooms = yield ("js", ZOOMS)
    assert zooms["same"] and zooms["length"] > 100, ("zooms", zooms)
    deep = yield ("js", DEEP)
    assert close(deep, [165, 165, 165], 8), ("round gradient at 2^30", deep)

    # The picker over the selection: a click opens it, a click on the
    # palette's red chooses it, one undo step.
    yield from click(200, 160)
    state = yield ("probe",)
    assert state["selection"] == [a] and state["colour"] is not None, ("selected", state)
    c = state["colour"]
    start = state["steps"]
    yield from click(c["x"] + c["w"] / 2, c["y"] + c["h"] / 2)
    state = yield ("probe",)
    assert state["red"] is not None, ("picker open", state)
    r = state["red"]
    yield from click(r["x"] + r["w"] / 2, r["y"] + r["h"] / 2)
    state = yield ("probe",)
    assert state["fills"][a] == "#dc2626", ("red", state)
    assert state["steps"] == start + 1, ("one step", state)
    assert state["red"] is None, ("picker closed", state)

    # A used as a background: a click does not select it, a drag moves the canvas.
    yield from click(700, 450)
    yield ("js", MARK % f'"{a}"')
    yield ("wait", 200)
    yield from click(200, 160)
    state = yield ("probe",)
    assert state["selection"] == [], ("background not selected", state)
    before = state["camera"]
    # Not so soon after the click that the press makes a double click.
    yield ("wait", 700)
    yield on_canvas(250, 180)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 7):
        yield on_canvas(250 + 10 * i, 180 + 5 * i)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert abs(state["camera"]["cx"] - (before["cx"] - 60)) < 1.5, ("pan", before, state)
    assert abs(state["camera"]["cy"] - (before["cy"] - 30)) < 1.5, ("pan", before, state)
    assert state["selection"] == [], ("still nothing selected", state)
    assert b in state["fills"], state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
