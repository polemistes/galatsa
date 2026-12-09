// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text of the media extension (namespace "galatsa.media"). Keys ending in
// ".step" name the undo step a command makes, as in "Undo insert video or sound".

import type nb from "./nb.ts";

export default {
  video: "Video",
  audio: "Sound",
  "state.unsupported": "This machine cannot play it",
  "state.missing": "The file is missing",
  insert: "Insert video or sound",
  "insert.step": "insert video or sound",
  set: "Change playing",
  "set.step": "playing change",
  "toggle-play": "Play or pause",
  "toggle-play.description": "Plays the selected video or sound, or pauses it",
  stop: "End playing",
  "stop.description": "Ends playing and shows the still picture again",
  play: "Start",
  "play.arrival": "When the slide is reached",
  "play.click": "On click",
  loop: "Repeat",
  across: "Play on over the next slides (background sound)",
  volume: "Volume",
  "trim-start": "Start at (seconds)",
  "trim-end": "End at (seconds, 0 for the end)",
  poster: "Still picture at (seconds)",
  "section.playing": "Playing",
  unit: "s",
  files: "Video and sound",
  "file-type.mp4": "MP4 video",
  "file-type.webm": "WebM video",
  "file-type.mov": "QuickTime video",
  "file-type.ogv": "Ogg video",
  "file-type.mp3": "MP3 sound",
  "file-type.m4a": "M4A sound",
  "file-type.ogg": "Ogg sound",
  "file-type.wav": "WAV sound",
  "file-type.flac": "FLAC sound",
  "notice.not-media": "“{name}” is not a video or sound the program knows.",
  "notice.unplayable":
    "This machine cannot play “{name}”. It is inserted, with a message where it stands. Saved as MP4 with H.264 it plays almost everywhere.",
  "notice.not-everywhere":
    "“{name}” plays here, but perhaps not on every machine ({format}). MP4 with H.264 plays almost everywhere.",
} satisfies Record<keyof typeof nb, string>;
