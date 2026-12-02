// SPDX-License-Identifier: GPL-3.0-or-later

// Crate versions in apps/desktop/src-tauri/Cargo.lock allowed to be younger
// than two weeks (scripts/check-rust-release-age.ts), each with its reason.
// Empty is the normal state.

import type { ReleaseAgeException } from "./release-age.ts";

export const RUST_RELEASE_AGE_EXCEPTIONS: readonly ReleaseAgeException[] = [];
