# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs in-place text editing of the development page (apps/web) in WebKitGTK.

Steps of tests/e2e/text-edit.spec.ts, with real input sent to the X server
with xdotool, in the system's WebKitGTK (the engine of the Linux desktop
app): on an empty document, the text tool makes a text box and starts
editing; typed text, Space and Shift+1 go into the text and do not move the
camera; Enter makes a paragraph and the box grows; Ctrl+Z takes the typing
back and Ctrl+Shift+Z brings it again; Escape ends editing and selects the
box; Enter edits it again. Then the text styles (docs/adr/0023): "Change the
style …" in the properties, and the size typed in the style's panel makes
the text larger with its box, as one undo step. Then a text box drawn with a
drag (docs/adr/0052): it keeps its height and grows downwards, and the
toolbar over the text makes what is typed bold.

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1920x1080x24" \\
        python3 tests/e2e/webkitgtk/text_check.py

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
base.TITLE = "Galatsa text check"
# Tall enough for the text's properties with a style's panel under them
# (Xvfb needs a screen that holds it: -s "-screen 0 1920x1080x24").
base.HEIGHT = 900

base.PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const live = editor.live;
  const texts = [...live.ids()]
    .filter((id) => !live.isGone(id) && live.get(id).type === "galatsa.text/text")
    .map((id) => {
      const e = editor.doc.getMap("elements").get(id);
      const data = e.get("data");
      return {
        id,
        text: data.get("text").toString(),
        h: e.toJSON().size.h,
        min: data.get("minHeight") ?? null,
        bold: data.get("bold") ?? null,
      };
    });
  const edit = document.querySelector(".galatsa-text-edit");
  const lines = edit ? [...edit.children].map((p) => p.textContent) : null;
  const canvas = document.querySelector(".galatsa-canvas canvas");
  const rect = canvas.getBoundingClientRect();
  const box = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  return JSON.stringify({
    texts,
    lines,
    focused: edit !== null && document.activeElement === edit,
    editing: editor.textEdit.id,
    selection: editor.selection,
    steps: editor.undo.undoStack.length,
    camera: [editor.camera.cx, editor.camera.cy, editor.camera.zoom],
    canvas: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    editStyle: box('[data-command="galatsa.text/edit-style"]'),
    styleSize: box('[data-key="body.fontSize"] input'),
    bodySize: editor.doc.getMap("settings").get("galatsa.text.style.body.fontSize") ?? null,
    toolbar: box(".galatsa-text-toolbar"),
    bold: box('.galatsa-text-toolbar [data-id="galatsa.text/bold"]'),
    editTop: edit ? edit.getBoundingClientRect().y : null,
  });
})()
"""


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)
    assert state["texts"] == [], state
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)
    ox, oy = state["canvas"]["x"], state["canvas"]["y"]
    WIDTH, HEIGHT = state["canvas"]["w"], state["canvas"]["h"]
    camera = state["camera"]

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(ox + x)), str(round(oy + y))])

    # Focus the canvas, pick the text tool, click.
    yield at(WIDTH * 0.9, HEIGHT * 0.9)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield ("xdo", ["key", "t"])
    yield ("wait", 200)
    yield at(WIDTH * 0.2, HEIGHT * 0.3)
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert len(state["texts"]) == 1 and state["focused"], state
    h0 = state["texts"][0]["h"]
    steps = state["steps"]
    # Typing, Space and Shift+1 stay in the text; Enter makes a paragraph.
    yield ("xdo", ["type", "--delay", "40", "Hello world"])
    yield ("xdo", ["key", "space", "shift+1", "Return"])
    yield ("xdo", ["type", "--delay", "40", "again"])
    yield ("wait", 400)
    state = yield ("probe",)
    assert state["texts"][0]["text"] == "Hello world !\nagain\n", state
    assert state["lines"] == ["Hello world !", "again"], state
    assert state["camera"] == camera, state
    assert state["texts"][0]["h"] > h0 * 1.9, state
    # Undo takes the typing back, redo brings it again.
    yield ("xdo", ["key", "ctrl+z"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["texts"][0]["text"] == "\n", state
    assert state["editing"] is not None, state
    yield ("xdo", ["key", "ctrl+shift+z"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["texts"][0]["text"] == "Hello world !\nagain\n", state
    # Escape ends editing and selects the box; Enter edits it again.
    yield ("xdo", ["key", "Escape"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["editing"] is None and state["lines"] is None, state
    assert state["selection"] == [state["texts"][0]["id"]], state
    yield ("xdo", ["key", "Return"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["focused"], state
    yield ("xdo", ["key", "Escape"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["steps"] >= steps + 1, state

    # The text styles: "Change the style …" opens the body text's panel, and a
    # size typed there makes the text and its box larger, as one undo step.
    # Escape ended editing and selected the box: its properties are shown.
    assert state["selection"] == [state["texts"][0]["id"]], state
    assert state["editStyle"] is not None, state
    button = state["editStyle"]
    yield at(button["x"] - ox, button["y"] - oy)
    yield ("xdo", ["click", "1"])
    yield ("wait", 400)
    state = yield ("probe",)
    assert state["styleSize"] is not None, state
    h1 = state["texts"][0]["h"]
    steps = state["steps"]
    field = state["styleSize"]
    yield at(field["x"] - ox, field["y"] - oy)
    yield ("xdo", ["click", "1"])
    yield ("xdo", ["key", "ctrl+a"])
    yield ("xdo", ["type", "--delay", "40", "48"])
    yield ("xdo", ["key", "Return"])
    yield ("wait", 400)
    state = yield ("probe",)
    assert state["bodySize"] == 48, state
    assert state["texts"][0]["h"] > h1 * 1.9, state
    assert state["steps"] == steps + 1, state

    # A text box drawn with a drag (docs/adr/0052): the height drawn stays,
    # and the box grows downwards when the text needs more. The toolbar over
    # the text makes what is typed bold, and gives the keyboard back.
    first = state["texts"][0]["id"]
    ox, oy = state["canvas"]["x"], state["canvas"]["y"]
    WIDTH, HEIGHT = state["canvas"]["w"], state["canvas"]["h"]
    zoom = state["camera"][2]
    yield at(WIDTH * 0.9, HEIGHT * 0.9)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield ("xdo", ["key", "t"])
    yield ("wait", 200)
    yield at(WIDTH * 0.45, HEIGHT * 0.5)
    yield ("xdo", ["mousedown", "1"])
    yield at(WIDTH * 0.55, HEIGHT * 0.6)
    yield ("wait", 100)
    state = yield ("probe",)
    assert len(state["texts"]) == 1, state
    yield at(WIDTH * 0.7, HEIGHT * 0.7)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 400)
    state = yield ("probe",)
    assert len(state["texts"]) == 2 and state["focused"], state

    def drawn_box(s):
        return next(t for t in s["texts"] if t["id"] != first)

    drawn = drawn_box(state)
    assert abs(drawn["h"] - HEIGHT * 0.2 / zoom) < 2, state
    assert drawn["min"] == drawn["h"], state
    assert state["toolbar"] is not None and state["bold"] is not None, state
    # The toolbar stands over the text.
    assert state["toolbar"]["y"] < state["editTop"], state
    button = state["bold"]
    yield at(button["x"] - ox, button["y"] - oy)
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert drawn_box(state)["bold"] is True, state
    assert state["focused"], state
    yield ("xdo", ["type", "--delay", "40", "Bold"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert drawn_box(state)["text"] == "Bold\n", state
    assert drawn_box(state)["h"] == drawn["h"], state
    # A press in the empty part of the box is in the text: the editing goes on.
    yield at(WIDTH * 0.6, HEIGHT * 0.68)
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["focused"] and state["editing"] == drawn["id"], state
    for _ in range(14):
        yield ("xdo", ["key", "Return"])
        yield ("xdo", ["type", "--delay", "20", "x"])
    yield ("wait", 400)
    state = yield ("probe",)
    assert drawn_box(state)["h"] > drawn["h"] * 1.1, state
    assert drawn_box(state)["min"] == drawn["min"], state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
