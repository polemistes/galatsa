# SPDX-License-Identifier: GPL-3.0-or-later
"""Checks presentation mode in WebKitGTK, with real input.

The steps of tests/e2e/presentation.spec.ts that real keys and a real mouse
can take in the system's WebKitGTK (the engine of the Linux desktop app): F5
starts the player on the open document; PageDown, the arrows and PageUp go
through the route; keys pressed in the middle of a transition are obeyed and
the camera ends exactly at the stop; a drag takes the camera, which pauses the
route, and Backspace returns to the stop; the wheel zooms, which does the
same, and "next" goes on; the last slide shows a frame by itself at the next
press and previous takes it back; O flies out to the overview and a double
click zooms to the frame under the pointer, as detours that never go on in
the path; reduced motion; the notes, shown over the presentation, since this
window opens no other, with their pictures; Escape ends the presentation and
the canvas has the keys again. Mouse and keys are sent to the X server with xdotool (XTEST).
Touch cannot be sent that way and is left to the browser tests.

Runs with the window and helpers of editor_check.py; see there for what it
needs. From the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \\
        python3 tests/e2e/webkitgtk/presentation_check.py

The port of the web app's Vite server is E2E_WEB_PORT, or 5198; a server
already listening there is used as it is.
"""

import os
import sys
import time

# Importing editor_check would leave a bytecode cache in the repository.
sys.dont_write_bytecode = True

import editor_check as check  # noqa: E402

check.PORT = int(os.environ.get("E2E_WEB_PORT", "5198"))
check.URL = f"http://localhost:{check.PORT}/?lang=en&fresh&scene=empty"
check.TITLE = "Galatsa presentation check"

# Makes three frames with a stop each, once, and tells where the editor and
# the player are.
check.PROBE = """
(() => {
  const dev = window.galatsaDev;
  const editor = dev && dev.editor();
  if (!editor) return JSON.stringify(null);
  if (!window.__galatsaKeys) {
    // Escape as the page sees it, and full screen as it changes.
    window.__galatsaKeys = [];
    window.addEventListener("keydown", (e) => {
      window.__galatsaKeys.push(e.key + " " + (document.fullscreenElement !== null) + " " + Math.round(performance.now()));
    }, true);
    document.addEventListener("fullscreenchange", () =>
      window.__galatsaKeys.push("change " + (document.fullscreenElement !== null) + " " + Math.round(performance.now())));
  }
  if (!window.__galatsaMade) {
    const frame = (x, y, fill, order, parent = null, w = 800, h = 450) => ({
      type: "core/frame", typeVersion: 1, parent, order,
      pos: { x, y, space: parent }, rebase: null, size: { w, h }, name: "",
      locked: false, rev: {}, deleted: {}, dissolved: false, purged: false, refs: [],
      ext: {}, data: { style: "rect", fill },
    });
    const pasted = editor.run("galatsa.basics/paste", { fragment: {
      elements: {
        a: frame(0, 0, "#ff0000", "a0"),
        b: frame(1000, 0, "#00ff00", "a1"),
        c: frame(0, 800, "#0000ff", "a2"),
        // A frame in the middle of the last one, which its slide shows by itself.
        d: frame(300, 125, "#ffff00", "a0", "c", 200, 200),
      },
      roots: ["a", "b", "c"], stops: {}, routes: {}, fallbackViews: {}, assets: {},
    } });
    const added = editor.run("galatsa.routes/add-stops-from-elements", { ids: pasted.value.ids });
    editor.run("galatsa.routes/set-stop-notes", { stop: added.value[1].stop, text: "Notes for green." });
    const inner = editor.live.children(pasted.value.ids[2])[0];
    const shown = editor.run("galatsa.routes/show-one-at-a-time", { ids: [inner] });
    editor.services.selection.set([]);
    window.__galatsaMade = added.ok && shown.ok && shown.value === added.value[2].stop;
  }
  const rect = document.querySelector(".galatsa-canvas").getBoundingClientRect();
  const root = document.querySelector(".galatsa-player");
  const player = editor.presenting;
  let view = null;
  if (player) {
    const picture = player.presentation.picture();
    view = picture.kind === "view" ? picture.view : null;
  }
  const notes = document.querySelector(".gp-notes");
  return JSON.stringify({
    made: window.__galatsaMade,
    width: rect.width,
    height: rect.height,
    presenting: root !== null,
    phase: root ? root.dataset.phase : null,
    position: root ? Number(root.dataset.position) : null,
    built: root ? Number(root.dataset.built) : null,
    detour: root ? root.dataset.detour : null,
    pictures: [...document.querySelectorAll(".gp-notes .gn-picture img")].map(
      (image) => !image.hidden && image.naturalWidth > 0),
    moving: player ? player.presentation.moving : false,
    reduced: player ? player.presentation.state.reducedMotion : null,
    screen: player ? player.stage.screen : null,
    view,
    fullscreen: document.fullscreenElement !== null,
    notes: notes && !notes.hidden ? notes.textContent : null,
    focused: document.activeElement && document.activeElement.className,
    inPlayer: root !== null && root.contains(document.activeElement),
    editorInert: document.querySelector(".galatsa-canvas").closest("[inert]") !== null,
    fullBack: (() => {
      const b = document.querySelector(".gp-full-back");
      return b !== null && !b.hidden;
    })(),
    keys: window.__galatsaKeys.slice(),
  });
})()
"""

FRAMES = [(0, 0), (1000, 0), (0, 800)]


def fitted(state, index):
    """The camera that shows frame `index` filling the stage."""
    x, y = FRAMES[index]
    screen = state["screen"]
    return {
        "space": None,
        "cx": x + 400,
        "cy": y + 225,
        "zoom": min(screen["width"] / 800, screen["height"] / 450),
    }


def scenario():
    state = None
    deadline = time.time() + 90
    while state is None:
        if time.time() > deadline:
            raise AssertionError("the editor did not start")
        yield ("wait", 250)
        state = yield ("probe",)
    assert state["made"], state
    window = check.xdo("search", "--name", check.TITLE).split()[0]
    check.xdo("windowfocus", window)
    W, H = state["width"], state["height"]

    def at(x: float, y: float):
        return ("xdo", ["mousemove", "--window", window, str(round(x)), str(round(y))])

    def key(keys: str):
        return ("xdo", ["key", keys])

    def settled(position: int, what: str):
        """Waits until the presentation shows step `position` at rest."""
        deadline = time.time() + 20
        while True:
            yield ("wait", 150)
            now = yield ("probe",)
            if now["phase"] == "stop" and now["position"] == position and not now["moving"]:
                assert now["view"] == fitted(now, position), (what, now)
                return now
            if time.time() > deadline:
                raise AssertionError((what, "did not come to the stop", now))

    # The canvas gets the keys; F5 starts the presentation at the first stop.
    yield at(W * 0.9, H * 0.9)
    yield ("xdo", ["click", "1"])
    yield ("wait", 200)
    yield key("Escape")
    yield key("F5")
    yield ("wait", 500)
    state = yield ("probe",)
    assert state["presenting"], ("F5", state)
    state = yield from settled(0, "start")
    print(f"full screen: {state['fullscreen']}", flush=True)

    # What clickers send, and the arrows.
    yield key("Next")
    state = yield from settled(1, "PageDown")
    yield key("Right")
    state = yield from settled(2, "right arrow")
    yield key("Prior")
    state = yield from settled(1, "PageUp")

    # Keys in the middle of transitions: each is obeyed, and the camera ends
    # exactly at the stop.
    yield key("Home")
    yield ("wait", 200)
    state = yield ("probe",)
    assert state["phase"] == "moving", ("in the middle", state)
    yield key("Right")
    yield ("wait", 150)
    yield key("Right")
    yield ("wait", 150)
    yield key("Left")
    state = yield from settled(1, "keys in the middle of a transition")

    # A drag in the middle of a flight takes the camera: the route is paused.
    yield key("Left")
    yield ("wait", 250)
    yield at(W * 0.5, H * 0.4)
    yield ("xdo", ["mousedown", "1"])
    for i in range(1, 6):
        yield at(W * 0.5 + 12 * i, H * 0.4 + 6 * i)
        yield ("wait", 30)
    yield ("xdo", ["mouseup", "1"])
    yield ("wait", 1200)
    state = yield ("probe",)
    assert state["phase"] == "roaming", ("drag", state)
    assert state["position"] == 1, ("the stop shown last", state)
    assert not state["moving"], ("at rest after the drag", state)
    # One key back to the stop.
    yield key("BackSpace")
    state = yield from settled(1, "Backspace")

    # The wheel zooms (the setting "Navigation" is "Mouse" by default);
    # "next" goes on with the route.
    before = state["view"]
    yield ("xdo", ["click", "5"])
    yield ("wait", 300)
    state = yield ("probe",)
    assert state["phase"] == "roaming", ("wheel", state)
    assert state["view"]["zoom"] < before["zoom"], ("wheel", before, state)
    yield key("Next")
    state = yield from settled(2, "next after roaming")

    # Out of full screen, the editor stays inert and Tab stays in the player;
    # the clicker goes on wherever Tab left the keyboard.
    # (WebKitGTK leaves full screen on F itself, without telling the page about
    # the key, so the player cannot tell it from a lost full screen and shows
    # its button back.)
    if state["fullscreen"]:
        yield key("f")
        yield ("wait", 600)
        state = yield ("probe",)
        assert not state["fullscreen"], ("F", state)
        assert state["presenting"], ("F", state)
    assert state["editorInert"], ("inert", state)
    for _ in range(8):
        yield key("Tab")
        yield ("wait", 60)
        state = yield ("probe",)
        assert state["inPlayer"], ("Tab", state)
    yield key("Prior")
    state = yield from settled(1, "PageUp after Tab")
    yield key("Next")
    state = yield from settled(2, "PageDown after Tab")
    # F takes it back to full screen, and the button goes.
    if state["fullBack"]:
        yield ("xdo", ["key", "f"])
        yield ("wait", 600)
        state = yield ("probe",)
        assert state["fullscreen"] and not state["fullBack"], ("F again", state)

    # Elements one at a time: the last slide begins without its yellow frame;
    # the next press shows it, where the camera is, and previous takes it back.
    assert state["built"] == 0, ("none shown on arrival", state)

    def built(count: int, what: str):
        deadline = time.time() + 10
        while True:
            yield ("wait", 150)
            now = yield ("probe",)
            if now["built"] == count and now["phase"] == "stop" and not now["moving"]:
                assert now["position"] == 2, (what, now)
                assert now["view"] == fitted(now, 2), (what, now)
                return now
            if time.time() > deadline:
                raise AssertionError((what, now))

    yield key("Next")
    state = yield from built(1, "an element shown")
    yield key("Prior")
    state = yield from built(0, "an element taken back")
    yield key("Next")
    state = yield from built(1, "an element shown again")

    def resting(what: str):
        deadline = time.time() + 20
        while True:
            yield ("wait", 150)
            now = yield ("probe",)
            if not now["moving"] and now["view"] is not None:
                return now
            if time.time() > deadline:
                raise AssertionError((what, "did not come to rest", now))

    def near(view, x: float, y: float, zoom: float):
        return (
            view["space"] is None
            and abs(view["cx"] - x) < 1e-6
            and abs(view["cy"] - y) < 1e-6
            and abs(view["zoom"] / zoom - 1) < 1e-9
        )

    # The overview: O flies out to all the content, as a detour from the path.
    yield key("o")
    state = yield from resting("the overview")
    assert state["phase"] == "roaming" and state["detour"] == "overview", ("O", state)
    assert state["position"] == 2 and state["built"] == 1, ("the slide shown last", state)
    # The frames cover 1800 by 1250 from the origin; 5 % of 1800 around them.
    screen = state["screen"]
    all_zoom = min(screen["width"] / 1980, screen["height"] / 1430)
    assert near(state["view"], 900, 625, all_zoom), ("all the content", state)

    # A double click zooms to the frame under the pointer, and never goes on.
    def on_stage(view, x: float, y: float):
        return (
            (x - view["cx"]) * view["zoom"] + screen["width"] / 2,
            (y - view["cy"]) * view["zoom"] + screen["height"] / 2,
        )

    yield at(*on_stage(state["view"], 1400, 225))
    yield ("xdo", ["click", "--repeat", "2", "--delay", "60", "1"])
    yield ("wait", 300)
    state = yield from resting("a double click")
    assert state["detour"] == "element", ("a double click", state)
    green = fitted(state, 1)
    assert near(state["view"], green["cx"], green["cy"], green["zoom"]), ("zoomed", state)
    yield ("wait", 700)
    state = yield ("probe",)
    assert state["phase"] == "roaming", ("a double click does not go on", state)
    assert state["position"] == 2 and state["built"] == 1, ("still the same slide", state)
    # Backspace goes back to the slide.
    yield key("BackSpace")
    state = yield from built(1, "back from the detour")

    # A click goes on (here: nothing after the last stop), reduced motion fades.
    yield key("m")
    yield ("wait", 200)
    state = yield ("probe",)
    assert state["reduced"] is True, ("M", state)
    yield key("Home")
    state = yield from settled(0, "reduced motion")
    yield at(W * 0.5, H * 0.4)
    yield ("xdo", ["click", "1"])
    state = yield from settled(1, "a click")

    # The notes: this window opens no other, so they are shown over the presentation.
    yield key("s")
    yield ("wait", 500)
    state = yield ("probe",)
    assert state["notes"] is not None and "Notes for green." in state["notes"], ("notes", state)
    assert state["presenting"], ("notes", state)
    # With a picture of the slide and of the next one.
    deadline = time.time() + 10
    while state["pictures"] != [True, True]:
        if time.time() > deadline:
            raise AssertionError(("the notes' pictures", state))
        yield ("wait", 200)
        state = yield ("probe",)

    # Opening the notes took the window out of full screen (the player's own
    # doing, so no button); F puts it back.
    if not state["fullscreen"]:
        yield key("f")
        yield ("wait", 600)
        state = yield ("probe",)
        assert state["fullscreen"], ("F before Escape", state)
    # Escape in full screen only leaves full screen; in the window it ends the
    # presentation, and the canvas has the keys again. (The notes, shown over
    # the presentation, did not take the window out of full screen.)
    if state["fullscreen"]:
        yield key("Escape")
        yield ("wait", 800)
        state = yield ("probe",)
        print(f"Escape in full screen, as the page saw it: {state['keys'][-3:]}", flush=True)
        assert state["presenting"], ("Escape in full screen", state)
        assert not state["fullscreen"], ("Escape in full screen", state)
        assert state["fullBack"], ("the button back to full screen", state)
    yield key("Escape")
    yield ("wait", 800)
    state = yield ("probe",)
    assert not state["presenting"], ("Escape", state)
    assert not state["editorInert"], ("inert after the end", state)
    assert state["focused"] == "galatsa-canvas", ("focus", state)
    assert not state["fullscreen"], ("full screen", state)


check.scenario = scenario

if __name__ == "__main__":
    sys.exit(check.main())
