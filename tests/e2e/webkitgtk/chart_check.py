# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs charts (docs/adr/0050-charts.md) on the development page in WebKitGTK.

Steps of tests/e2e/chart.spec.ts, with real input sent to the X server with
xdotool, in the system's WebKitGTK (the engine of the Linux desktop app): the
chart tool from the Insert menu draws a chart and selects it, and its data
sheet shows; a value typed in a field and Enter saves it as one undo step
and goes on to the field under it; a category's label is typed and saved
with Tab; then a real paste: the clipboard holds cells as a spreadsheet puts
them there, labels with Norwegian letters and values, and Ctrl+V in a
category's field pastes them from that field on, the chart growing.
(xdotool cannot type letters such as å under Xvfb: they come by the paste.)

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1920x1080x24" \\
        python3 tests/e2e/webkitgtk/chart_check.py

(A screen of xvfb-run's default size may be too small for the window: the
Insert menu is then folded away.)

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
base.TITLE = "Galatsa chart check"

base.PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const live = editor.live;
  const charts = [...live.ids()].filter(
    (id) => !live.isGone(id) && live.get(id).type === "galatsa.chart/chart",
  );
  const panel = document.querySelector('[data-panel="galatsa.chart/sheet"]');
  const sheet = panel
    ? [...panel.querySelectorAll("tr")].map((row) =>
        [...row.querySelectorAll("th, td")].map((cell) => {
          const input = cell.querySelector("input");
          return input ? input.value : (cell.textContent || "").trim();
        }),
      )
    : null;
  const field = (row, col) => {
    const el = panel && panel.querySelector(`input[data-row="${row}"][data-col="${col}"]`);
    if (!el) return null;
    el.scrollIntoView({ block: "nearest" });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  const active = document.activeElement;
  const canvas = document.querySelector(".galatsa-canvas canvas");
  const rect = canvas.getBoundingClientRect();
  const box = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  return JSON.stringify({
    charts,
    selection: editor.selection,
    sheet,
    focus: active && active.dataset ? [active.dataset.row, active.dataset.col] : null,
    fields: { v11: field(1, 1), l30: field(3, 0), v31: field(3, 1) },
    steps: editor.undo.undoStack.length,
    canvas: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    insertMenu: box('[data-id="editor/insert-menu"]'),
    chartEntry: box('[role="menu"] [data-id="galatsa.chart/chart"]'),
  });
})()
"""


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)
    assert state["charts"] == [], state
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)
    ox, oy = state["canvas"]["x"], state["canvas"]["y"]
    WIDTH, HEIGHT = state["canvas"]["w"], state["canvas"]["h"]

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(ox + x)), str(round(oy + y))])

    def page(point):
        return ("xdo", ["mousemove", "--window", window, str(round(point["x"])), str(round(point["y"]))])

    # Focus the canvas, then the chart tool from the Insert menu.
    yield at(WIDTH * 0.9, HEIGHT * 0.9)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    assert state["insertMenu"] is not None, state
    yield page(state["insertMenu"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["chartEntry"] is not None, state
    yield page(state["chartEntry"])
    yield ("xdo", ["click", "1"])
    yield ("wait", 300)
    # Draw the chart's box.
    yield at(WIDTH * 0.15, HEIGHT * 0.2)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 9):
        t = i / 8
        yield at(WIDTH * (0.15 + 0.6 * t), HEIGHT * (0.2 + 0.5 * t))
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 500)
    state = yield ("probe",)
    assert len(state["charts"]) == 1, state
    assert state["selection"] == state["charts"], state
    assert state["sheet"] is not None and len(state["sheet"]) == 4, state
    # A value, then Enter: one step, and on to the field under it.
    steps = state["steps"]
    yield page(state["fields"]["v11"])
    yield ("xdo", ["click", "1"])
    yield ("xdo", ["key", "ctrl+a"])
    yield ("xdo", ["type", "--delay", "40", "12.5"])
    yield ("xdo", ["key", "Return"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["sheet"][1][1] == "12.5", state
    assert state["focus"] == ["2", "1"], state
    assert state["steps"] == steps + 1, state
    # A label, left with Tab.
    yield page(state["fields"]["l30"])
    yield ("xdo", ["click", "1"])
    yield ("xdo", ["key", "ctrl+a"])
    yield ("xdo", ["type", "--delay", "40", "March"])
    yield ("xdo", ["key", "Tab"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["sheet"][3][0] == "March", state
    # Cells on the clipboard, as a spreadsheet puts them there; Ctrl+V in a field.
    from gi.repository import Gdk  # noqa: PLC0415 (GTK 4, loaded by editor_check)

    text = "Blåbær\t10\t20\t30\nÆble\t11\t21\t31\n"
    Gdk.Display.get_default().get_clipboard().set_content(
        Gdk.ContentProvider.new_for_bytes(
            "text/plain;charset=utf-8", GLib.Bytes.new(text.encode())
        )
    )
    yield ("wait", 200)
    yield page(state["fields"]["l30"])
    yield ("xdo", ["click", "1"])
    yield ("xdo", ["key", "ctrl+v"])
    yield ("wait", 600)
    state = yield ("probe",)
    sheet = state["sheet"]
    assert len(sheet) == 5 and len(sheet[0]) == 4, state
    assert sheet[3] == ["Blåbær", "10", "20", "30"], state
    assert sheet[4] == ["Æble", "11", "21", "31"], state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
