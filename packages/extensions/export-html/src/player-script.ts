// SPDX-License-Identifier: GPL-3.0-or-later

// The virtual module's type, also for programs that compile this source.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- an ambient module declaration cannot be imported
/// <reference path="./virtual.d.ts" />

// The standalone player's script, as the program's build made it
// (`virtual:galatsa-player-script`, apps/web/player-script/plugin.ts). In a
// module of its own, loaded only when a presentation is exported, so that
// the player's 200 kB are not part of the editor's start.

export { default } from "virtual:galatsa-player-script";
