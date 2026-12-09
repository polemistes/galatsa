// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Whether this machine can play videos and sounds at all. The desktop app
// on Linux plays them through the system's GStreamer; where its plugins are
// missing, WebKitGTK's page process stops answering at the first media
// element, and the whole page with it. The app looks for the plugins at the
// start and, where they are missing, says so here: no media element is
// made, a video shows its still picture, and the user is told once what to
// install (docs/adr/0040, "Video and sound").

let missing: readonly string[] | null = null;
let tell: (() => void) | null = null;
let told = false;

/**
 * Says that media cannot be played on this machine (`what` names what is
 * missing), and how to tell the user, once, when something would play.
 * Null: they can.
 */
export function refuseMedia(what: readonly string[] | null, tellUser?: () => void): void {
  missing = what !== null && what.length > 0 ? [...what] : null;
  tell = tellUser ?? null;
  told = false;
}

/** True where no media element may be made; the first time, the user is told. */
export function mediaRefused(): boolean {
  if (missing === null) return false;
  if (!told && tell !== null) {
    told = true;
    tell();
  }
  return true;
}

/** What is missing, or null. */
export function mediaMissing(): readonly string[] | null {
  return missing;
}
