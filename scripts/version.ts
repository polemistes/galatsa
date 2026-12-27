// SPDX-License-Identifier: GPL-3.0-or-later

// The program's version (docs/adr/0046-release.md). It is written in one
// place, the root package.json; the desktop app reads it from there
// (tauri.conf.json names the file), and the release workflow and the Linux
// packages read it from there when they build. Two copies cannot read it:
// the Rust crate's Cargo.toml and the Arch PKGBUILD in the repository. This
// script sets them with the version and checks that they agree.
//
// Usage:
//   node scripts/version.ts            prints the version
//   node scripts/version.ts --check    fails if a copy differs (pnpm check)
//   node scripts/version.ts --set 0.2.0  sets the version everywhere
//   node scripts/version.ts --map-data prints the version of the map data
//
// The Linux packages of map data have a version of their own
// (docs/adr/0081-map-data-in-the-editions.md): packages/map-data/edition.json,
// where the tests of the data say when it is to be raised. The Arch PKGBUILD
// cannot read it either, and is checked with the others.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const PACKAGE = join(ROOT, "package.json");
const CARGO = join(ROOT, "apps/desktop/src-tauri/Cargo.toml");
const PKGBUILD = join(ROOT, "apps/desktop/packaging/arch/PKGBUILD");
const MAP_DATA = join(ROOT, "packages/map-data/edition.json");
const MAP_DATA_PKGBUILD = join(ROOT, "apps/desktop/packaging/arch-map-data/PKGBUILD");
const TAURI = join(ROOT, "apps/desktop/src-tauri/tauri.conf.json");

/** A version as the packages take it: numbers and dots, optionally a pre-release. */
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

interface Copy {
  readonly file: string;
  read(text: string): string | null;
  write(text: string, version: string): string;
}

const copies: readonly Copy[] = [
  {
    file: CARGO,
    read: (text) => /^version = "([^"]+)"$/m.exec(text)?.[1] ?? null,
    write: (text, v) => text.replace(/^version = "[^"]+"$/m, `version = "${v}"`),
  },
  {
    // Arch's pkgver takes no hyphen: a pre-release is written with an underscore.
    file: PKGBUILD,
    read: (text) => /^pkgver=(.+)$/m.exec(text)?.[1]?.replace(/_/g, "-") ?? null,
    write: (text, v) => text.replace(/^pkgver=.+$/m, `pkgver=${v.replace(/-/g, "_")}`),
  },
];

export function version(): string {
  const raw = JSON.parse(readFileSync(PACKAGE, "utf8")) as { version?: unknown };
  if (typeof raw.version !== "string" || !VERSION.test(raw.version))
    throw new Error(
      `package.json has no version a package takes: ${String(raw.version)}`,
    );
  return raw.version;
}

/** The version of the packages of map data. */
export function mapDataVersion(): string {
  return (JSON.parse(readFileSync(MAP_DATA, "utf8")) as { version: string }).version;
}

function problems(v: string): string[] {
  const out: string[] = [];
  const data = /^pkgver=(.+)$/m.exec(readFileSync(MAP_DATA_PKGBUILD, "utf8"))?.[1];
  if (data !== mapDataVersion())
    out.push(`${MAP_DATA_PKGBUILD}: ${data ?? "no version"}, not ${mapDataVersion()}`);
  for (const copy of copies) {
    const found = copy.read(readFileSync(copy.file, "utf8"));
    if (found !== v) out.push(`${copy.file}: ${found ?? "no version"}, not ${v}`);
  }
  const tauri = JSON.parse(readFileSync(TAURI, "utf8")) as { version?: unknown };
  if (tauri.version !== "../../../package.json")
    out.push(
      `${TAURI}: the version must be read from package.json ("../../../package.json")`,
    );
  return out;
}

const args = process.argv.slice(2);
if (import.meta.main) {
  if (args[0] === "--set") {
    const v = args[1] ?? "";
    if (!VERSION.test(v)) {
      console.error(`Not a version: ${v}`);
      process.exit(2);
    }
    const text = readFileSync(PACKAGE, "utf8");
    writeFileSync(
      PACKAGE,
      text.replace(/^ {2}"version": "[^"]+",$/m, `  "version": "${v}",`),
    );
    for (const copy of copies)
      writeFileSync(copy.file, copy.write(readFileSync(copy.file, "utf8"), v));
    console.log(v);
  } else if (args[0] === "--check") {
    const found = problems(version());
    if (found.length > 0) {
      console.error(`The version differs:\n${found.join("\n")}`);
      process.exit(1);
    }
    console.log(`Version check passed: ${version()} everywhere.`);
  } else if (args[0] === "--map-data") console.log(mapDataVersion());
  else console.log(version());
}
