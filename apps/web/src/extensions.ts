// SPDX-License-Identifier: GPL-3.0-or-later

// The program's extensions: text, shapes, images, paths and slides
// (routes), and the exports (pictures as PNG and JPG). The shape, image, text
// and selection sketches are left out: the
// extensions replace three of them, and the editor's own selection tool
// (galatsa.select) is loaded first and is the default tool. In a file of its
// own, so that the tests of the whole program load the same list as the page.

import { exportImageExtension } from "@galatsa/extension-export-image";
import { imageExtension } from "@galatsa/extension-image";
import { routesExtension } from "@galatsa/extension-routes";
import { shapeExtension } from "@galatsa/extension-shape";
import { textExtension } from "@galatsa/extension-text";

export const PROGRAM_EXTENSIONS = [
  textExtension,
  shapeExtension,
  imageExtension,
  routesExtension,
  exportImageExtension,
] as const;
