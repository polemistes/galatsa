// SPDX-License-Identifier: GPL-3.0-or-later

// The standalone player's built script, which the program's build provides
// (apps/web/player-script/plugin.ts): one minified script, as text.
declare module "virtual:galatsa-player-script" {
  const script: string;
  export default script;
}

// A file's text, as Vite and Vitest import it (the tests read the fonts' licence so).
declare module "*?raw" {
  const text: string;
  export default text;
}
