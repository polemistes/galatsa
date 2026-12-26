# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs inserting a map (docs/adr/0074-inserting-a-map.md) in WebKitGTK.

Steps of tests/e2e/map-insert.spec.ts, with real input sent to the X server
with xdotool, in the system's WebKitGTK (the engine of the Linux desktop
app): Insert, Map, "Kaukasus" and Enter give a map with its data, made in the
worker from the map data, and its relief drawn over it
(docs/adr/0079-map-topography.md); then its view is changed with the button over the
selection, a drag of the world, the wheel, and Enter, as one undo step; and
Ctrl+Z has the first view back with its data at once. Then a colour set is
chosen, a country picked with a click and coloured
(docs/adr/0078-layers-colours-and-disputed-areas.md).

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1920x1080x24" \\
        python3 tests/e2e/webkitgtk/map_check.py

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
base.TITLE = "Galatsa map check"

base.PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const live = editor.live;
  const maps = [...live.ids()]
    .filter((id) => !live.isGone(id) && live.get(id).type === "galatsa.map/map")
    .map((id) => {
      const { view, cut, relief, theme } = editor.scene.stored(id).data;
      const name = editor.doc.getMap("elements").get(live.parentOf(id)).get("name");
      const shaded = (theme ?? "atlas") !== "atlas" || relief?.for === view.id;
      return { name, view, done: cut?.for === view.id && shaded };
    });
  const [map] = [...live.ids()].filter(
    (id) => !live.isGone(id) && live.get(id).type === "galatsa.map/map",
  );
  const data = map === undefined ? null : editor.scene.stored(map).data;
  const canvas = document.querySelector(".galatsa-canvas canvas");
  const rect = canvas.getBoundingClientRect();
  const box = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  // How many points of a grid over the canvas are dark: slopes in the shade.
  const { data: pixels } = canvas
    .getContext("2d")
    .getImageData(0, 0, canvas.width, canvas.height);
  let shade = 0;
  for (let i = 0; i < pixels.length; i += 4 * 17)
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 420) shade++;
  const field = document.querySelector(".view-panel input[role=combobox]");
  return JSON.stringify({
    maps,
    shade,
    drawn: !editor.renderer.stats.imagesIncomplete,
    tool: editor.tools.current,
    steps: editor.undo.undoStack.length,
    zoom: editor.camera.zoom,
    canvas: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    insertMenu: box('[data-id="editor/insert-menu"]'),
    mapEntry: box('[role="menu"] [data-id="galatsa.map/new-map"]'),
    changeView: box('button[data-command="galatsa.map/change-view"]'),
    field: field === null ? null : { text: field.value, focus: field === document.activeElement },
    notice: editor.notice,
    look: data && { theme: data.theme ?? "atlas", areas: data.areas.entries },
    relief: data?.relief ?? null,
    picked: editor.services.parts.get()?.parts ?? null,
    theme: box('.map-panel [data-theme="political"]'),
    swatch: box(".map-panel .swatch:nth-child(4)"),
  });
})()
"""


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)
    assert state["maps"] == [], state
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)
    ox, oy = state["canvas"]["x"], state["canvas"]["y"]
    width, height = state["canvas"]["w"], state["canvas"]["h"]

    def page(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(y))])

    def at(x: float, y: float):
        return page(ox + x * width, oy + y * height)

    def done():
        """Waits until the map there is has the data for what it shows."""
        for _ in range(120):
            state = yield ("probe",)
            if len(state["maps"]) == 1 and state["maps"][0]["done"] and state["drawn"]:
                return state
            yield ("wait", 250)
        raise AssertionError(state)

    yield at(0.9, 0.9)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield page(state["insertMenu"]["x"], state["insertMenu"]["y"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["mapEntry"] is not None, state
    yield page(state["mapEntry"]["x"], state["mapEntry"]["y"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["field"] == {"text": "", "focus": True}, state
    # Enter right after the last letter.
    yield ("xdo", ["type", "--delay", "30", "Kaukasus"])
    yield ("xdo", ["key", "Return"])
    state = yield from done()
    first = state["maps"][0]
    assert first["name"] == "Caucasus Mountains", state
    assert 42 < first["view"]["center"][0] < 46, state
    assert state["field"] is None and state["tool"] == "galatsa.select/select", state
    assert state["steps"] == 1 and state["notice"] is None, state
    # The mountains are there, in light and shade.
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["relief"] is not None and state["shade"] > 80, state

    assert state["changeView"] is not None, state
    yield page(state["changeView"]["x"], state["changeView"]["y"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 400)
    state = yield ("probe",)
    assert state["tool"] == "galatsa.map/view", state
    yield at(0.5, 0.5)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 9):
        yield at(0.5 - 0.02 * i, 0.5 + 0.01 * i)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("xdo", ["click", "4"])
    yield ("wait", 200)
    state = yield ("probe",)
    # Held back, and the canvas has not moved.
    assert state["maps"][0]["view"] == first["view"], state
    zoom = state["zoom"]
    yield ("xdo", ["key", "Return"])
    yield ("wait", 200)
    state = yield from done()
    second = state["maps"][0]
    assert second["view"]["center"][0] > first["view"]["center"][0], state
    assert second["view"]["width"] < first["view"]["width"], state
    assert state["steps"] == 2 and state["zoom"] == zoom, state
    yield ("xdo", ["key", "ctrl+z"])
    yield ("wait", 100)
    state = yield ("probe",)
    assert state["maps"] == [first], state

    # How it looks (docs/adr/0078-layers-colours-and-disputed-areas.md): a colour
    # set, a country picked with a click on it, and a colour for it.
    assert state["look"]["theme"] == "atlas", state
    yield page(state["theme"]["x"], state["theme"]["y"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield at(0.5, 0.5)
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["look"]["theme"] == "political", state
    # It has no relief: the picture is out of the map.
    assert state["relief"] is None, state
    assert len(state["picked"]) == 1 and state["swatch"] is not None, state
    yield page(state["swatch"]["x"], state["swatch"]["y"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    state = yield ("probe",)
    assert list(state["look"]["areas"]) == state["picked"], state
    assert state["steps"] == 3 and state["maps"] == [first], state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
