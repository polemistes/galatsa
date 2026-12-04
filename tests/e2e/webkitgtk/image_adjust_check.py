# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs image adjustments and masks (docs/adr/0051) in WebKitGTK.

Steps of tests/e2e/image-adjust.spec.ts in the system's WebKitGTK (the
engine of the Linux desktop app), on the development page in advanced mode:

- a picture of four colours, adjusted (brightness, contrast, saturation, a
  tint) and masked by an ellipse, has the colours the matrix gives within 4
  levels on the canvas and in the pictures the PNG and SVG exports draw, and
  nothing in a corner the mask leaves out; a larger picture's matrix is
  applied in a worker;
- the brightness slider in the properties, dragged with real input sent to
  the X server with xdotool, changes nothing until it is let go, then
  writes once (one undo step).

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1920x1080x24" \\
        python3 tests/e2e/webkitgtk/image_adjust_check.py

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
base.TITLE = "Galatsa image adjustment check"
base.TIMEOUT_S = 180

# As in image-adjust.spec.ts.
EXPECTED = [[188, 76, 50], [130, 113, 131], [255, 166, 45], [134, 149, 87]]
LEVELS = 4

# Starts the pixel steps once (they run in the page, asynchronously) and
# reports where they are, with the slider's place and the undo steps.
base.PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const slider = document.querySelector(
    '.galatsa-properties [data-key="brightness"] input[type="range"]');
  const r = slider && slider.getBoundingClientRect();
  const id = window.__adjustId;
  const element = id && editor.scene.element(id);
  const base = {
    slider: r ? { x: r.x, y: r.y + r.height / 2, w: r.width } : null,
    steps: editor.undo.undoStack.length,
    brightness: id ? editor.doc.getMap("elements").get(id).get("data").get("brightness") : null,
    preview: element ? element.data.brightness : null,
  };
  if (window.__adjustCheck === undefined) {
    window.__adjustCheck = { done: false };
    const settle = async () => {
      for (let i = 0; i < 1000; i++) {
        editor.renderNow();
        if (!editor.renderer.stats.imagesIncomplete && !editor.renderer.images.busy) return true;
        await new Promise((r) => setTimeout(r, 20));
      }
      return false;
    };
    (async () => {
      const out = { done: true };
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 48;
        const ctx = canvas.getContext("2d");
        ["#ef4444", "#3b82f6", "#eab308", "#10b981"].forEach((c, i) => {
          ctx.fillStyle = c;
          ctx.fillRect((i % 2) * 32, Math.floor(i / 2) * 24, 32, 24);
        });
        const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
        await editor.importFiles([new File([blob], "four.png", { type: "image/png" })]);
        const id = editor.selection[0];
        const settings = { brightness: 0.1, contrast: 0.3, saturation: -0.4,
          tint: "#ff660080", mask: "ellipse" };
        for (const [key, value] of Object.entries(settings))
          if (!editor.run("galatsa.image/set-style", { ids: [id], key, value }).ok)
            throw new Error(`${key} refused`);
        editor.services.selection.set([]);
        const b = editor.services.scene.bounds(id);
        editor.services.camera.set({ space: null, cx: b.x + b.w / 2, cy: b.y + b.h / 2,
          zoom: 400 / b.w });
        out.settled = await settle();
        const el = document.querySelector(".galatsa-canvas canvas");
        const k = el.width / el.clientWidth;
        const copy = document.createElement("canvas");
        copy.width = el.width;
        copy.height = el.height;
        const c2 = copy.getContext("2d");
        c2.drawImage(el, 0, 0);
        const cx = el.clientWidth / 2, cy = el.clientHeight / 2;
        const at = (dx, dy) => [...c2.getImageData(
          Math.round((cx + dx) * k), Math.round((cy + dy) * k), 1, 1).data];
        out.canvas = { colours: [at(-100, -75), at(100, -75), at(-100, 75), at(100, 75)],
          corner: at(-195, -145), beside: at(-300, 0) };
        const size = { width: 640, height: 480 };
        const region = { space: null, rect: b };
        const sample = async (blob) => {
          const image = new Image();
          const url = URL.createObjectURL(blob);
          image.src = url;
          await image.decode();
          const c = document.createElement("canvas");
          c.width = size.width;
          c.height = size.height;
          const g = c.getContext("2d");
          g.drawImage(image, 0, 0, size.width, size.height);
          URL.revokeObjectURL(url);
          const px = (x, y) => [...g.getImageData(x, y, 1, 1).data];
          return { colours: [px(160, 120), px(480, 120), px(160, 360), px(480, 360)],
            corner: px(8, 8) };
        };
        const png = await editor.renderer.renderRegion(region,
          { ...size, mediaType: "image/png", transparent: true });
        out.png = await sample(new Blob([png], { type: "image/png" }));
        const svg = await (await editor.renderer.renderRegionSvg(region, size,
          { transparent: true })).finish();
        out.svg = await sample(new Blob([svg], { type: "image/svg+xml" }));
        // A larger picture, drawn from a reduced version: its matrix is
        // applied in the worker.
        const large = document.createElement("canvas");
        large.width = 1600;
        large.height = 1200;
        const lg = large.getContext("2d");
        lg.fillStyle = "#3b82f6";
        lg.fillRect(0, 0, 1600, 1200);
        const jpeg = await new Promise((r) => large.toBlob(r, "image/jpeg", 0.9));
        await editor.importFiles([new File([jpeg], "large.jpg", { type: "image/jpeg" })]);
        const big = editor.selection[0];
        editor.run("galatsa.image/set-style", { ids: [big], key: "filter", value: "grayscale" });
        editor.services.selection.set([]);
        const bb = editor.services.scene.bounds(big);
        editor.services.camera.set({ space: null, cx: bb.x + bb.w / 2, cy: bb.y + bb.h / 2,
          zoom: 900 / bb.w });
        out.largeSettled = await settle();
        out.adjuster = editor.renderer.images.adjusterKind;
        out.adjusts = editor.renderer.images.stats.adjusts;
        // The four colours in view and selected again, for the slider.
        editor.services.camera.set({ space: null, cx: b.x + b.w / 2, cy: b.y + b.h / 2,
          zoom: 400 / b.w });
        editor.services.selection.set([id]);
        window.__adjustId = id;
      } catch (error) {
        out.error = String(error && error.stack || error);
      }
      window.__adjustCheck = out;
    })();
  }
  return JSON.stringify({ ...base, check: window.__adjustCheck });
})()
"""


def near(actual, expected):
    return all(abs(a - e) <= LEVELS for a, e in zip(actual, expected))


def scenario():
    state = None
    while state is None or not state["check"].get("done"):
        yield ("wait", 300)
        state = yield ("probe",)
    check = state["check"]
    print({k: v for k, v in check.items()}, flush=True)
    assert "error" not in check, check
    assert check["settled"], check
    for name in ("canvas", "png", "svg"):
        for i, colour in enumerate(check[name]["colours"]):
            assert near(colour, EXPECTED[i]), (name, i, colour)
    assert check["canvas"]["corner"] == check["canvas"]["beside"], check
    assert check["png"]["corner"][3] == 0 and check["svg"]["corner"][3] == 0, check
    assert check["largeSettled"] and check["adjuster"] == "worker", check
    assert check["adjusts"] >= 1, check

    # The slider, dragged with real input: nothing written until let go.
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["slider"] is not None, state
    window = base.xdo("search", "--name", base.TITLE).split()[0]
    base.xdo("windowfocus", window)
    s = state["slider"]
    steps = state["steps"]
    assert state["brightness"] == 0.1, state

    def at(x: float):
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(s["y"]))])

    # The thumb stands at 0.1, a little right of the middle.
    start = s["x"] + s["w"] * 0.55
    yield at(start)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 16):
        yield at(start + i * s["w"] * 0.02)
        yield ("wait", 30)
    state = yield ("probe",)
    assert state["steps"] == steps and state["brightness"] == 0.1, state
    assert state["preview"] > 0.1, state
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 500)
    state = yield ("probe",)
    print({"steps": state["steps"] - steps, "brightness": state["brightness"]}, flush=True)
    assert state["steps"] == steps + 1, state
    assert state["brightness"] > 0.2, state


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
