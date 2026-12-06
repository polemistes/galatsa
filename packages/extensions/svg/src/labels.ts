// SPDX-License-Identifier: GPL-3.0-or-later

import { messageKey, type Label } from "@galatsa/extension-api";
import type { BundleKey } from "@galatsa/i18n";
import { svgMessages } from "./messages/index.ts";

export const SVG_EXTENSION = "galatsa.svg";

export function svgLabel(key: BundleKey<typeof svgMessages>): Label {
  return messageKey(svgMessages, key);
}
