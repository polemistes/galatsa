// SPDX-License-Identifier: GPL-3.0-or-later

// The standalone player's script, as the program's build made it
// (`virtual:galatsa-player-script`, apps/web/player-script/plugin.ts). In a
// module of its own, loaded only when a presentation is exported, so that
// the player's 200 kB are not part of the editor's start.

export { default } from "virtual:galatsa-player-script";
