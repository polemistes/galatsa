// SPDX-License-Identifier: GPL-3.0-or-later

// Text of the player in English (namespace "player"). The keys keep the names
// in the code (route, stop); the text uses the words of the interface (path,
// slide), see docs/terminology.md.

export default {
  label: "Presentation",
  next: "Next",
  previous: "Previous",
  back: "Back to the slide",
  overview: "Overview",
  stops: "Slides and paths",
  position: "{number} of {count}",
  "position.none": "No slides",
  "stop.numbered": "Slide {number}",
  route: "Path",
  "route.numbered": "Path {number}",
  laser: "Laser pointer",
  motion: "Reduced motion",
  notes: "Notes",
  fullscreen: "Full screen",
  "fullscreen.back": "Back to full screen",
  exit: "End",
  close: "Close",
  "with-key": "{label} ({key})",
  "key.backspace": "Backspace",
  "key.backspace.mac": "delete",
  "key.escape": "Esc",
  "status.paused": "The path is paused. {key} goes back to the slide.",
  "status.motion.on": "Reduced motion is on",
  "status.motion.off": "Reduced motion is off",
  "status.motion.system":
    "Reduced motion is on because the system asks for reduced motion. {key} turns it off.",
  "status.laser.on": "The laser pointer is on",
  "status.laser.off": "The laser pointer is off",
  "status.goto": "Go to slide {number}: press Enter",
  "notes.title": "Presenter notes",
  "notes.none": "No notes for this slide.",
  "notes.next": "Next: {name}",
  "notes.next.build": "Next: element {number} of {count} on this slide",
  "notes.now": "Shown now",
  "notes.builds":
    "{count, plural, one {Shown now: {number} of # element} other {Shown now: {number} of # elements}}",
  "notes.last": "This is the last slide.",
  "notes.paused": "Paused, away from the path",
  "notes.clock": "The time is",
  "notes.elapsed": "Time used",
  "notes.reset": "Reset the time",
  "notes.blocked":
    "The browser did not open a separate window, so the notes are shown here. Allow pop-up windows to get them in a window of their own.",
};
