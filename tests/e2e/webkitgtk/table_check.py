# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs tables (docs/adr/0048-tables.md) on the development page in WebKitGTK.

Steps of tests/e2e/table.spec.ts, with real input sent to the X server with
xdotool, in the system's WebKitGTK (the engine of the Linux desktop app): the
table tool from the Insert menu draws a table and edits its first cell;
typed text goes into the cell; Tab goes on from cell to cell and makes a new
row after the last; Shift+Tab goes back; the arrow keys go on at the edge
of a cell's text; Ctrl+Z takes back the typing in a cell, and the table's
height with it; Escape ends editing and the table stays. Then a real paste
(docs/adr/0049-table-paste.md): the clipboard holds cells as a spreadsheet
puts them there, HTML and tab-separated text, and Ctrl+V in a cell pastes
them from that cell on, the table growing.

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \\
        python3 tests/e2e/webkitgtk/table_check.py

The port of the web app's Vite server is E2E_WEB_PORT, or 5198; a server
already running there is used.
"""

import os
import sys

# Importing editor_check would otherwise leave a __pycache__ folder here.
sys.dont_write_bytecode = True
import editor_check as base  # noqa: E402
from gi.repository import GLib  # noqa: E402 (GTK 4, picked by editor_check)

base.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
base.URL = f"http://localhost:{base.PORT}/?scene=empty&lang=en"
base.TITLE = "Galatsa table check"

base.PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const live = editor.live;
  const tables = [...live.ids()]
    .filter((id) => !live.isGone(id) && live.get(id).type === "galatsa.table/table")
    .map((id) => {
      const e = editor.doc.getMap("elements").get(id);
      const data = e.get("data").toJSON();
      const order = (m) =>
        Object.entries(m)
          .sort(([a, x], [b, y]) => (x.order < y.order ? -1 : x.order > y.order ? 1 : a < b ? -1 : 1))
          .map(([key]) => key);
      const texts = order(data.rows).map((r) =>
        order(data.cols).map((c) => String(data.cells[`${r}:${c}`] ?? "").replace(/\\n$/, "")),
      );
      return { id, texts, h: e.toJSON().size.h };
    });
  const edit = document.querySelector(".galatsa-text-edit");
  const canvas = document.querySelector(".galatsa-canvas canvas");
  const rect = canvas.getBoundingClientRect();
  const box = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  return JSON.stringify({
    tables,
    focused: edit !== null && document.activeElement === edit,
    editing: editor.textEdit.id,
    steps: editor.undo.undoStack.length,
    canvas: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    insertMenu: box('[data-id="editor/insert-menu"]'),
    tableEntry: box('[role="menu"] [data-id="galatsa.table/table"]'),
  });
})()
"""


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)
    assert state["tables"] == [], state
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)
    ox, oy = state["canvas"]["x"], state["canvas"]["y"]
    WIDTH, HEIGHT = state["canvas"]["w"], state["canvas"]["h"]

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(ox + x)), str(round(oy + y))])

    def page(point):
        return ("xdo", ["mousemove", "--window", window, str(round(point["x"])), str(round(point["y"]))])

    # Focus the canvas, then the table tool from the Insert menu.
    yield at(WIDTH * 0.9, HEIGHT * 0.9)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    assert state["insertMenu"] is not None, state
    yield page(state["insertMenu"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["tableEntry"] is not None, state
    yield page(state["tableEntry"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    # Draw the table's box.
    yield at(WIDTH * 0.15, HEIGHT * 0.3)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 9):
        t = i / 8
        yield at(WIDTH * (0.15 + 0.6 * t), HEIGHT * (0.3 + 0.05 * t))
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 400)
    state = yield ("probe",)
    assert len(state["tables"]) == 1 and state["focused"], state
    # Nine cells and a Tab after each: a fourth row.
    for word in ["Fruit", "Price", "Count", "Bluebery", "49", "2", "Apple", "12", "10"]:
        yield ("xdo", ["type", "--delay", "40", word])
        yield ("xdo", ["key", "Tab"])
        yield ("wait", 100)
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["tables"][0]["texts"] == [
        ["Fruit", "Price", "Count"],
        ["Bluebery", "49", "2"],
        ["Apple", "12", "10"],
        ["", "", ""],
    ], state
    # Shift+Tab back to "10"; Left at its start goes on to "12", at its end.
    yield ("xdo", ["key", "shift+Tab"])
    yield ("xdo", ["key", "Home", "Left"])
    yield ("xdo", ["type", "--delay", "40", "!"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["tables"][0]["texts"][2] == ["Apple", "12!", "10"], state
    # Up from the first line goes to "49".
    yield ("xdo", ["key", "Up"])
    yield ("xdo", ["type", "--delay", "40", "?"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["tables"][0]["texts"][1] == ["Bluebery", "49?", "2"], state
    # Typing that wraps makes the table taller; Ctrl+Z takes both back.
    h0 = state["tables"][0]["h"]
    yield ("xdo", ["type", "--delay", "20", " and a text long enough to wrap onto more lines"])
    yield ("wait", 400)
    state = yield ("probe",)
    assert state["tables"][0]["h"] > h0, state
    yield ("xdo", ["key", "ctrl+z"])
    yield ("wait", 400)
    state = yield ("probe",)
    # The typing since "?" is one step, or one with it: either way the height is back.
    assert state["tables"][0]["texts"][1][1] in ("49", "49?"), state
    assert abs(state["tables"][0]["h"] - h0) < 1e-6 * h0, state
    # Escape ends editing; the table stays.
    yield ("xdo", ["key", "Escape"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["editing"] is None and len(state["tables"]) == 1, state
    # A click in the first cell edits it (the table tool is still on).
    yield at(WIDTH * 0.15 + 20, HEIGHT * 0.3 + 6)
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["focused"], state
    # Cells on the clipboard, as a spreadsheet puts them there.
    from gi.repository import Gdk  # noqa: PLC0415 (GTK 4, loaded by editor_check)

    html = "<table><tr><td>Å</td><td><b>ø</b></td><td>x</td><td>y</td></tr>"
    html += "<tr><td>1</td><td>2</td><td>3</td><td>4</td></tr></table>"
    text = "Å\tø\tx\ty\n1\t2\t3\t4\n"
    providers = [
        Gdk.ContentProvider.new_for_bytes("text/html", GLib.Bytes.new(html.encode())),
        Gdk.ContentProvider.new_for_bytes(
            "text/plain;charset=utf-8", GLib.Bytes.new(text.encode())
        ),
    ]
    Gdk.Display.get_default().get_clipboard().set_content(
        Gdk.ContentProvider.new_union(providers)
    )
    yield ("wait", 200)
    yield ("xdo", ["key", "ctrl+v"])
    yield ("wait", 600)
    state = yield ("probe",)
    texts = state["tables"][0]["texts"]
    assert texts[0] == ["Å", "ø", "x", "y"], state
    assert texts[1][:4] == ["1", "2", "3", "4"], state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
