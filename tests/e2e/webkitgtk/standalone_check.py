# SPDX-License-Identifier: GPL-3.0-or-later
"""Checks the standalone player in WebKitGTK, from disk, with real input.

The steps of tests/e2e/standalone-player.spec.ts that real keys and a real
mouse can take in the system's WebKitGTK (the engine of the Linux desktop
app): the main sample's page, opened from a file (file://), shows its start
screen with the fonts loaded; a click on Start presents it; PageDown goes
through the path, with the elements of the second slide one at a time and
the white box the third slide hides; a drag takes the camera off the path
and Backspace brings it back; O shows the overview and O again goes back;
Escape ends the presentation and the start screen is back. Then the hostile
sample's page: its title stays text and no script of its own runs. Every
page must make no request but for file:, data:, blob: and about: (the
page's resource timing), break nothing in its content security policy, and
throw no error.

The pages are written by packages/player/scripts/sample-pages.ts, which this
runs first. Needs what editor_check.py needs; from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \\
        python3 tests/e2e/webkitgtk/standalone_check.py
"""

import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

# Importing editor_check would leave a bytecode cache in the repository.
sys.dont_write_bytecode = True

import editor_check as check  # noqa: E402
from editor_check import GLib, Gtk, WebKit  # noqa: E402

TITLE = "Galatsa standalone player check"
WIDTH, HEIGHT = 1280, 720
TIMEOUT_S = 180

COLORS = {
    "first": "#ef4444",
    "second": "#22c55e",
    "build": "#facc15",
    "third": "#3b82f6",
}

# Before the page's own script: what it breaks and what it throws.
WATCH = """
window.__violations = [];
window.__errors = [];
document.addEventListener("securitypolicyviolation", (e) =>
  window.__violations.push(e.violatedDirective + " " + e.blockedURI));
window.addEventListener("error", (e) => window.__errors.push(String(e.message)));
window.addEventListener("unhandledrejection", (e) => window.__errors.push(String(e.reason)));
"""

PROBE = """
(() => {
  const start = document.querySelector(".gs-start");
  const root = document.querySelector(".galatsa-player");
  const canvas = root && root.querySelector(".gp-stage canvas");
  let middle = null;
  if (canvas) {
    const d = canvas.getContext("2d").getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
    middle = "#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join("");
  }
  const go = document.querySelector(".gs-go");
  const box = go && go.getBoundingClientRect();
  return JSON.stringify({
    state: start ? start.dataset.state || null : null,
    fonts: start ? start.dataset.fonts || null : null,
    title: (document.querySelector(".gs-start h1") || {}).textContent || null,
    go: box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null,
    presenting: root !== null,
    phase: root ? root.dataset.phase : null,
    position: root ? Number(root.dataset.position) : null,
    built: root ? Number(root.dataset.built) : null,
    detour: root ? root.dataset.detour : null,
    middle,
    mirror: root ? root.querySelector(".gp-mirror").textContent : null,
    requests: performance.getEntriesByType("resource").map((e) => e.name)
      .filter((name) => !/^(file|data|blob|about):/.test(name)),
    violations: window.__violations || null,
    errors: window.__errors || null,
    pwned: window.__galatsaPwned === undefined ? null : window.__galatsaPwned,
    storage: (() => {
      try {
        return localStorage.getItem("galatsa.player.motion");
      } catch (e) {
        return "refused: " + e.name;
      }
    })(),
  });
})()
"""


def scenario(pages: pathlib.Path):
    """The steps: ("probe",), ("wait", ms), ("xdo", args) and ("load", url)."""

    def ready():
        deadline = time.time() + 60
        while True:
            yield ("wait", 200)
            now = yield ("probe",)
            if now["state"] == "ready" and now["fonts"] == "loaded":
                return now
            if time.time() > deadline:
                raise AssertionError(("the start screen did not come", now))

    def clean(now):
        assert now["requests"] == [], ("requests that left the page", now)
        assert now["violations"] == [], ("breaches of the policy", now)
        assert now["errors"] == [], ("errors in the page", now)

    yield ("load", (pages / "main.html").as_uri())
    state = yield from ready()
    assert state["title"] == "Galatsa: avspilleren alene", state
    window = check.xdo("search", "--name", TITLE).split()[0]
    check.xdo("windowfocus", window)

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(y))])

    def key(keys: str):
        return ("xdo", ["key", keys])

    def settled(position: int, built: int, what: str):
        deadline = time.time() + 20
        while True:
            yield ("wait", 150)
            now = yield ("probe",)
            if now["phase"] == "stop" and now["position"] == position and now["built"] == built:
                yield ("wait", 450)  # past a fade of an element
                return (yield ("probe",))
            if time.time() > deadline:
                raise AssertionError((what, "did not come to the slide", now))

    yield at(state["go"]["x"], state["go"]["y"])
    yield ("xdo", ["click", "1"])
    state = yield from settled(0, 0, "Start")
    assert state["middle"] == COLORS["first"], state
    assert "Galatsa: avspilleren alene" in state["mirror"], state
    for position, built, colour in [
        (1, 0, "second"),
        (1, 1, "build"),
        (1, 2, "build"),
        (2, 0, "third"),
    ]:
        yield key("Next")
        state = yield from settled(position, built, f"PageDown to {position}, {built}")
        assert state["middle"] == COLORS[colour], (position, built, state)

    # A drag takes the camera off the path; Backspace brings it back.
    yield at(WIDTH * 0.9, HEIGHT * 0.5)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 9):
        yield at(WIDTH * (0.9 - 0.07 * i), HEIGHT * 0.5)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 1000)
    state = yield ("probe",)
    assert state["phase"] == "roaming", ("drag", state)
    assert state["middle"] != COLORS["third"], ("drag", state)
    yield key("BackSpace")
    state = yield from settled(2, 0, "Backspace")
    assert state["middle"] == COLORS["third"], state

    # The overview, and back.
    yield key("o")
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["detour"] == "overview", ("O", state)
    yield key("o")
    state = yield from settled(2, 0, "O again")
    yield key("m")
    yield ("wait", 200)

    # Escape (from full screen first) ends it; the start screen is back.
    for _ in range(3):
        state = yield ("probe",)
        if not state["presenting"]:
            break
        yield key("Escape")
        yield ("wait", 500)
    state = yield ("probe",)
    assert not state["presenting"] and state["state"] == "ready", ("Escape", state)
    clean(state)
    # Reduced motion, chosen with M while presenting, is kept where the
    # browser keeps anything for a page from disk (said, not required).
    print(f"kept for the page: {state['storage']!r}", flush=True)

    # The hostile sample: its title is text, and nothing of it runs.
    yield ("load", (pages / "hostile.html").as_uri())
    state = yield from ready()
    assert state["title"].startswith("</script><script>"), state
    yield at(state["go"]["x"], state["go"]["y"])
    yield ("xdo", ["click", "1"])
    state = yield from settled(0, 0, "Start the hostile sample")
    assert "</script>" in state["mirror"], state
    assert state["pwned"] is None, state
    clean(state)


def main() -> int:
    work = pathlib.Path(tempfile.mkdtemp(prefix="galatsa-standalone-"))
    outcome = {"ok": False, "error": None}
    try:
        made = subprocess.run(
            ["pnpm", "--filter", "@galatsa/player", "run", "sample-pages", str(work / "pages")],
            capture_output=True,
            text=True,
        )
        if made.returncode != 0:
            raise SystemExit(f"sample-pages failed:\n{made.stdout}\n{made.stderr}")
        session = WebKit.NetworkSession.new(str(work / "data"), str(work / "cache"))
        Gtk.init()
        loop = GLib.MainLoop()
        view = WebKit.WebView(network_session=session)
        view.get_settings().set_enable_fullscreen(True)
        view.get_user_content_manager().add_script(
            WebKit.UserScript.new(
                WATCH,
                WebKit.UserContentInjectedFrames.TOP_FRAME,
                WebKit.UserScriptInjectionTime.START,
                None,
                None,
            )
        )
        window = Gtk.Window(title=TITLE)
        window.set_default_size(WIDTH, HEIGHT)
        window.set_child(view)
        window.present()
        steps = scenario(work / "pages")
        loading = {"waiting": None}

        def advance(value=None) -> None:
            try:
                step = steps.send(value)
            except StopIteration:
                outcome["ok"] = True
                loop.quit()
                return
            except Exception as error:  # an assertion, or xdotool failing
                outcome["error"] = f"failed: {error!r}"
                loop.quit()
                return
            kind = step[0]
            if kind == "wait":
                GLib.timeout_add(step[1], lambda: (advance(), False)[1])
            elif kind == "load":
                loading["waiting"] = True
                view.load_uri(step[1])
            elif kind == "xdo":
                try:
                    check.xdo(*step[1])
                except subprocess.CalledProcessError as error:
                    outcome["error"] = f"failed: xdotool {step[1]}: {error.stderr}"
                    loop.quit()
                    return
                GLib.timeout_add(20, lambda: (advance(), False)[1])
            else:

                def done(source, result) -> None:
                    try:
                        value = source.evaluate_javascript_finish(result)
                        advance(json.loads(value.to_string()))
                    except GLib.Error as error:
                        outcome["error"] = f"failed: {error.message}"
                        loop.quit()

                view.evaluate_javascript(PROBE, -1, None, None, None, done)

        def on_load(_view, event) -> None:
            if event == WebKit.LoadEvent.FINISHED and loading["waiting"]:
                loading["waiting"] = False
                advance()

        view.connect("load-changed", on_load)
        GLib.timeout_add_seconds(
            TIMEOUT_S, lambda: (outcome.update(error="failed: timeout"), loop.quit())[1] or False
        )
        version = f"{WebKit.get_major_version()}.{WebKit.get_minor_version()}.{WebKit.get_micro_version()}"
        print(f"WebKitGTK {version}", flush=True)
        GLib.idle_add(lambda: (advance(), False)[1])
        loop.run()
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print("done: every step passed" if outcome["ok"] else outcome["error"], flush=True)
    return 0 if outcome["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
