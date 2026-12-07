// SPDX-License-Identifier: GPL-3.0-or-later

// The notice an exported presentation carries at the top of its page, in a
// comment: what the file is, the player's licence with the Galatsa Player
// Exception and where its source code is, and the fonts' copyright and
// licence. The SIL Open Font License asks that every copy of the fonts
// "contains the above copyright notice and this license", which "can be
// included either as stand-alone text files, human-readable headers or in
// the appropriate machine-readable metadata fields within text or binary
// files" (condition 2, https://openfontlicense.org/open-font-license-official-text/);
// the comment is a human-readable header. See docs/adr/0035-html-export.md.

/** Where the source code of the player is, with its licence and the exception. */
export const SOURCE_URL = "https://github.com/polemistes/galatsa";

/** The exception's text in the source, under `SOURCE_URL`. */
export const EXCEPTION_PATH = "LICENSES/AdditionRef-Galatsa-Player-exception-1.0.txt";

/**
 * The copyright notice of the bundled fonts (Noto Sans, Noto Serif, Noto Sans
 * Mono), the same for all three, as their licence files give it.
 */
export const FONT_COPYRIGHT =
  "Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)";

/**
 * The SIL Open Font License 1.1 as the fonts' licence files give it after
 * their copyright line, word for word (html.test.ts compares it with the file).
 */
export const FONT_LICENCE = `This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
`;

/**
 * A font's name as it can stand in an HTML comment: the name comes from the
 * font's file, and "--", "<" and ">" could end the comment early.
 */
function inComment(name: string): string {
  return name.replace(/[<>]/g, "").replace(/-{2,}/g, "-");
}

/** The notice, as text for an HTML comment, naming the font families in the file. */
export function notice(
  families: readonly string[],
  ownFonts: readonly string[] = [],
): string {
  const lines = [
    "",
    "Galatsa presentation",
    "",
    "This file was exported from Galatsa, a presentation program, and",
    "contains a copy of the Galatsa player, which shows the presentation.",
    "",
    "The Galatsa player is free software under the GNU General Public",
    "License, version 3 or later, with the Galatsa Player Exception,",
    "version 1.0. Under the exception, this file may be given on under",
    "terms of its maker's choice, and the presentation in it is not",
    "covered by the GPL.",
    "",
    `The player's source code, the GPL and the exception: ${SOURCE_URL}`,
    `(the exception: ${EXCEPTION_PATH})`,
  ];
  if (families.length > 0)
    lines.push(
      "",
      `The fonts in this file (${families.join(", ")}) are licensed under the`,
      "SIL Open Font License, Version 1.1:",
      "",
      FONT_COPYRIGHT,
      "",
      FONT_LICENCE,
    );
  // The presentation's own fonts go as their files are, with the copyright
  // and licence their 'name' tables hold (docs/adr/0058-own-fonts.md).
  if (ownFonts.length > 0)
    lines.push(
      "",
      `The presentation's own fonts (${ownFonts.map(inComment).join(", ")}) are in this file`,
      "as their files are, with their copyright and licence in the files.",
    );
  return `${lines.join("\n")}\n`;
}
