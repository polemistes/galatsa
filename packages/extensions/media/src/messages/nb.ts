// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Text of the media extension (namespace "galatsa.media"). Keys ending in
// ".step" name the undo step a command makes, as in "Angre innsetting av video".

export default {
  video: "Video",
  audio: "Lyd",
  "state.unsupported": "Kan ikke spilles på denne maskina",
  "state.missing": "Fila mangler",
  insert: "Sett inn video eller lyd",
  "insert.step": "innsetting av video eller lyd",
  set: "Endre avspilling",
  "set.step": "endring av avspilling",
  "toggle-play": "Spill av eller pause",
  "toggle-play.description":
    "Spiller av den valgte videoen eller lyden, eller setter den på pause",
  stop: "Avslutt avspilling",
  "stop.description": "Avslutter avspillingen og viser stillbildet igjen",
  play: "Start",
  "play.arrival": "Når bildet nås",
  "play.click": "Ved klikk",
  loop: "Gjenta",
  across: "Spill videre over neste bilder (bakgrunnslyd)",
  volume: "Lydstyrke",
  "trim-start": "Start ved (sekunder)",
  "trim-end": "Slutt ved (sekunder, 0 for slutten)",
  poster: "Stillbilde ved (sekunder)",
  "section.playing": "Avspilling",
  unit: "s",
  files: "Video og lyd",
  "file-type.mp4": "MP4-video",
  "file-type.webm": "WebM-video",
  "file-type.mov": "QuickTime-video",
  "file-type.ogv": "Ogg-video",
  "file-type.mp3": "MP3-lyd",
  "file-type.m4a": "M4A-lyd",
  "file-type.ogg": "Ogg-lyd",
  "file-type.wav": "WAV-lyd",
  "file-type.flac": "FLAC-lyd",
  "notice.not-media": "«{name}» er ikke en video eller lyd programmet kjenner.",
  "notice.unplayable":
    "«{name}» kan ikke spilles på denne maskina. Den er satt inn, med en melding der den står. Lagre den som MP4 med H.264, så spilles den nesten overalt.",
  "notice.not-everywhere":
    "«{name}» spilles her, men kanskje ikke på alle maskiner ({format}). MP4 med H.264 spilles nesten overalt.",
};
