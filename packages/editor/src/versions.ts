// SPDX-License-Identifier: GPL-3.0-or-later

// The version history of the open presentation (docs/adr/0043-version-history.md):
// the versions the store keeps beside it (`StorageSession.versions`), shown
// in a dialog where one can be looked at in the player, opened as a copy, or
// restored, and where the user can keep the presentation as it is now under
// a name.

import type { VersionInfo } from "@galatsa/storage";
import type { I18n } from "@galatsa/i18n";

/** The dialog, opened through the panel service. */
export const VERSIONS_DIALOG = "editor.shell/versions";

/** When a version was taken, as the list shows it. */
export function versionTime(i18n: I18n, version: Pick<VersionInfo, "at">): string {
  return i18n.formatDate(version.at, { dateStyle: "medium", timeStyle: "short" });
}
