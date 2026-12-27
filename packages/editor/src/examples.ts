// SPDX-License-Identifier: GPL-3.0-or-later

// Finished presentations that come with the program, to look at, present and
// change (docs/adr/0091-an-example-with-maps.md), given by the program
// (`EditorAppOptions.examples`): the start page lists them, and the quick guide
// offers one where it tells how such a thing is made.

import type { Locale } from "@galatsa/i18n";

export interface Example {
  readonly id: string;
  /** Keys of the messages with its name, which is its presentation's title too, and what it shows. */
  readonly title: string;
  readonly about: string;
  /** The part of the quick guide that offers it (`GuideSection.id`). */
  readonly part?: string;
  /** Where its presentation file and a picture of it are, in a language of the program. */
  readonly files: Readonly<
    Record<Locale, { readonly file: string; readonly picture: string }>
  >;
}

/**
 * How opening an example went: it is open; its file was not to be had (the web
 * edition without a network, before it has been opened once); or the presentation
 * that was open could not be stored, and the user is asked what to do with it.
 */
export type ExampleOutcome = "opened" | "absent" | "held";
