# SPDX-License-Identifier: GPL-3.0-or-later
"""Plays a video of the development page in WebKitGTK, and measures it.

The engine of the Linux desktop app plays media through GStreamer. Steps
from tests/e2e/media.spec.ts: the test video (tests/e2e/fixtures/media,
VP8 and Opus in WebM) comes in through the editor's import with its still
picture stored, plays on the canvas with its pictures drawn into it (many
colours where it stands, not an empty box), and pauses. Then the measurement
F3-09a starts with (docs/adr/0064): with
MEDIA_MEASURE_FILE naming a 1080p30 video inside the repository (a file of
the measurement, not checked in; .mp4 or .webm), it is played filling the
canvas for eight seconds, and the canvas's draws per second, the time of a
draw and the video's dropped pictures are printed. Under xvfb the engine
decoded the first picture of a 1080p VP9 file but no more ("Failed to decode
frame"); H.264 in MP4 played.

It uses the window, server and event loop of editor_check.py. Run it without
a visible window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1920x1080x24" \\
        python3 tests/e2e/webkitgtk/media_check.py

The port of the web app's Vite server is E2E_WEB_PORT, or 5198; a server
already running there is used.
"""

import json
import os
import sys

# Importing editor_check would otherwise leave a __pycache__ folder here.
sys.dont_write_bytecode = True
import editor_check as base  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
base.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
base.URL = f"http://localhost:{base.PORT}/?scene=empty&lang=en&mode=advanced"
base.TITLE = "Galatsa media check"
MEASURE = os.environ.get("MEDIA_MEASURE_FILE")

# Starts the work named by window.__mediaWant once, and reports where it stands.
PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  const want = window.__mediaWant;
  const s = (window.__media ||= { started: {}, result: {} });
  if (want && !s.started[want.name]) {
    s.started[want.name] = true;
    (async () => {
      try {
        if (want.name.startsWith("import")) {
          const blob = await (await fetch(want.url)).blob();
          const before = new Set(editor.live.ids());
          const mp4 = want.url.endsWith(".mp4");
          const name = mp4 ? "video.mp4" : "video.webm";
          const type = mp4 ? "video/mp4" : "video/webm";
          await editor.importFiles([new File([blob], name, { type })]);
          for (let i = 0; i < 400 && editor.importing; i++)
            await new Promise((done) => setTimeout(done, 50));
          const id = [...editor.live.ids()].find(
            (i) => !before.has(i) && editor.live.get(i)?.type === "galatsa.media/video",
          );
          const asset = editor.scene.element(id).data.asset;
          const app = await dev.ready;
          const stills = await app.state.document.session.previewFacts(asset);
          const p = editor.live.get(id);
          editor.fit({ x: p.pos.x, y: p.pos.y, w: p.size.w, h: p.size.h });
          editor.services.selection.set([id]);
          s.result[want.name] = { id, stills: stills.length };
        } else if (want.name.startsWith("toggle")) {
          editor.run("galatsa.media/toggle-play");
          s.result[want.name] = true;
        } else if (want.name === "measure") {
          const id = want.id;
          const video = editor.media.elementOf(id);
          const stats = editor.renderer.stats;
          const q0 = video.getVideoPlaybackQuality();
          const f0 = stats.frames;
          const times = [];
          let last = stats.frames;
          const started = performance.now();
          await new Promise((done) => {
            const tick = () => {
              if (stats.frames !== last) { last = stats.frames; times.push(stats.lastFrameMs); }
              if (performance.now() - started < 8000) requestAnimationFrame(tick); else done();
            };
            requestAnimationFrame(tick);
          });
          const seconds = (performance.now() - started) / 1000;
          const q1 = video.getVideoPlaybackQuality();
          times.sort((a, b) => a - b);
          s.result.measure = {
            drawsPerSecond: (stats.frames - f0) / seconds,
            frameMsP50: times[Math.floor(times.length * 0.5)] ?? 0,
            frameMsP95: times[Math.floor(times.length * 0.95)] ?? 0,
            videoFrames: q1.totalVideoFrames - q0.totalVideoFrames,
            dropped: q1.droppedVideoFrames - q0.droppedVideoFrames,
            size: [video.videoWidth, video.videoHeight],
          };
        }
      } catch (error) {
        s.result[want.name] = { error: String(error) };
      }
    })();
  }
  const id = s.result.import && s.result.import.id;
  // How many colours the canvas shows on 25 points inside the video: the
  // test picture has many, a film strip two, a picture not drawn one.
  const colours = (() => {
    const b = id && editor.renderer.screenBounds(id);
    const el = document.querySelector(".galatsa-canvas canvas");
    if (!b || !el) return null;
    const xs = b.corners.map((p) => p.x), ys = b.corners.map((p) => p.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    const w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
    const k = el.width / el.getBoundingClientRect().width;
    const ctx = el.getContext("2d");
    const out = new Set();
    for (let a = 1; a <= 5; a++)
      for (let c = 1; c <= 5; c++)
        out.add(ctx.getImageData(Math.floor((x0 + (w * a) / 6) * k), Math.floor((y0 + (h * c) / 6) * k), 1, 1).data.join(","));
    return out.size;
  })();
  const hd = s.result["import-hd"] && s.result["import-hd"].id;
  const el = hd ? editor.media.elementOf(hd) : null;
  return JSON.stringify({
    result: s.result,
    state: id ? editor.media.state(id) ?? null : null,
    hd: hd ? editor.media.state(hd) ?? null : null,
    hdError: el && el.error ? el.error.code + " " + el.error.message : null,
    hdReady: el ? el.readyState : null,
    frames: editor.renderer.stats.frames,
    colours,
  });
})()
"""
base.PROBE = PROBE


def want(name: str, **extra) -> str:
    return f"window.__mediaWant = {json.dumps({'name': name, **extra})};"


def scenario():
    state = None
    while state is None:
        yield ("wait", 250)
        state = yield ("probe",)

    def until(test, ms=20000):
        waited = 0
        while True:
            current = yield ("probe",)
            if test(current):
                return current
            if waited > ms:
                raise AssertionError(current)
            yield ("wait", 200)
            waited += 200

    def do(name: str, **extra):
        base.PROBE = want(name, **extra) + PROBE
        current = yield ("probe",)
        base.PROBE = PROBE
        return current

    url = f"/@fs{ROOT}/tests/e2e/fixtures/media/clip.webm"
    yield from do("import", url=url)
    state = yield from until(lambda s: "import" in s["result"])
    assert "error" not in state["result"]["import"], state
    assert state["result"]["import"]["stills"] > 0, state
    vid = state["result"]["import"]["id"]
    state = yield from until(lambda s: s["state"] == "paused")
    # A picture of the video on the canvas, not an empty box: the engine drew
    # none from a video outside the page.
    state = yield from until(lambda s: (s["colours"] or 0) >= 6, 5000)
    yield from do("toggle-1")
    state = yield from until(lambda s: s["state"] == "playing")
    frames = state["frames"]
    yield ("wait", 1000)
    state = yield ("probe",)
    assert state["frames"] > frames + 10, ("pictures drawn while playing", frames, state)
    assert (state["colours"] or 0) >= 6, ("the video's pictures on the canvas", state)
    yield from do("toggle-2")
    yield from until(lambda s: s["state"] == "paused")
    if MEASURE:
        rel = os.path.relpath(os.path.abspath(MEASURE), ROOT)
        base.PROBE = PROBE
        # A new document is not needed: the measured video comes in beside it.
        yield from do("import-hd", url=f"/@fs{ROOT}/{rel}")
        state = yield from until(lambda s: "import-hd" in s["result"], 60000)
        hd = state["result"]["import-hd"]["id"]
        state = yield from until(lambda s: s["hd"] not in (None, "loading"), 30000)
        print(f"1080p video: {state['hd']} {state['hdError']} ready {state['hdReady']}", flush=True)
        yield from do("toggle-3")
        state = yield from until(lambda s: s["hd"] == "playing", 10000)
        yield ("wait", 1500)
        yield from do("measure", id=hd)
        state = yield from until(lambda s: "measure" in s["result"], 20000)
        print(f"WebKitGTK 1080p30 drawn into the canvas: {json.dumps(state['result']['measure'])}", flush=True)
    del vid


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
