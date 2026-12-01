// SPDX-License-Identifier: GPL-3.0-or-later

// Faults of the program that tests meet in some browsers or on some systems,
// named once, for `test.fail(condition, …)`. Each is expected to fail where
// it says until the program is fixed; then the mark is taken away.

/**
 * The path panel at 1280 x 720 has room for three thumbnails only with a
 * narrow interface font. The editor's interface uses `system-ui`; where that
 * is a wider font (DejaVu Sans on GitHub's Ubuntu runners), the row "New
 * path / Delete path / Edit path" in the path panel wraps onto two lines, and
 * the list loses about 30 pixels. Reproduced on Linux by giving the
 * interface DejaVu Sans: the list's height goes from 492 to 463.
 */
export const PATH_PANEL_WIDE_FONT =
  "the path panel's button row wraps with a wide system font (DejaVu Sans on GitHub's runners)";
