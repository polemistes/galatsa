// SPDX-License-Identifier: GPL-3.0-or-later

// What "About Galatsa" tells, given by the program (`EditorAppOptions.about`):
// which version it is, and what it carries that others have made
// (docs/adr/0081-map-data-in-the-editions.md).

/** Something others have made that is in the program. */
export interface Credit {
  /** What it is called, by those who made it. */
  readonly name: string;
  /** Who made it, as they like to be named. */
  readonly by: string;
  /** The licence, by its short name (SPDX); or the key of a message with the terms. */
  readonly license?: string;
  readonly terms?: string;
  /** Where to read about it (https). */
  readonly address: string;
}

export interface About {
  readonly version: string;
  /** Where the program's source is (https). */
  readonly address: string;
  readonly fonts: readonly Credit[];
  readonly mapData: readonly Credit[];
}
