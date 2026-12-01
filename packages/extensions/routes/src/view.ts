// SPDX-License-Identifier: GPL-3.0-or-later

// The viewing part of the routes extension, for a viewer (the player): only
// its identity, since playing routes is the player's own and a viewer shows
// none of the extension's texts (they are the editing part's, in index.ts).
// Imports no editing code, no panel, no texts and no editor
// ("@galatsa/extension-routes/view").

import { EXTENSION_API_VERSION, defineViewExtension } from "@galatsa/extension-api";

/** The extension's id, and its message namespace. */
export const ROUTES_EXTENSION = "galatsa.routes";

export const routesViewExtension = defineViewExtension({
  id: ROUTES_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
});
