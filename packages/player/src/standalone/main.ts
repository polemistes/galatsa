// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The entry of the standalone player's script (vite.config.ts builds it into
// one file): it shows the presentation the page carries. See app.ts and
// docs/adr/0030-the-standalone-player.md.

import { runStandalone } from "./app.ts";

const run = (): void => {
  runStandalone(document);
};
if (document.readyState === "loading")
  document.addEventListener("DOMContentLoaded", run, { once: true });
else run();
