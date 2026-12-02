// SPDX-License-Identifier: GPL-3.0-or-later

// What a program wrote outside its own folder: a list of the files under
// some folders before it runs, and the files that are new or changed after.
// Used by the tests of the portable editions on Windows and macOS (the home
// folder is too large and too busy to be empty, as it is on Linux).
//
// Usage:
//   node scripts/files-outside.ts snapshot <list.json> <folder>... [--skip <folder>]...
//   node scripts/files-outside.ts compare <before.json> <after.json> [--allow <regex>]...
//
// compare prints every new or changed file and fails if one of them is not
// matched by an --allow pattern (matched against the path with / as the
// separator). Folders it cannot read are passed over.

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

type Listing = Record<string, string>;

function flags(args: string[], name: string): string[] {
  const found: string[] = [];
  for (let i = 0; i < args.length; i++)
    if (args[i] === name && args[i + 1]) found.push(args[++i]!);
  return found;
}

function plain(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i]!.startsWith("--")) i++;
    else out.push(args[i]!);
  }
  return out;
}

function list(folder: string, skip: Set<string>, into: Listing) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (skip.has(resolve(path))) continue;
    if (entry.isDirectory()) list(path, skip, into);
    else if (entry.isFile()) {
      try {
        const s = statSync(path);
        into[path.replaceAll("\\", "/")] = `${s.size}:${s.mtimeMs}`;
      } catch {
        // Gone while listed.
      }
    }
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "snapshot") {
  const [out, ...folders] = plain(rest);
  const skip = new Set(flags(rest, "--skip").map((f) => resolve(f)));
  const listing: Listing = {};
  for (const folder of folders) list(folder, skip, listing);
  writeFileSync(out!, JSON.stringify(listing));
  console.log(`${Object.keys(listing).length} files listed`);
} else if (command === "compare") {
  const [beforePath, afterPath] = plain(rest);
  const allow = flags(rest, "--allow").map((p) => new RegExp(p));
  const before = JSON.parse(readFileSync(beforePath!, "utf8")) as Listing;
  const after = JSON.parse(readFileSync(afterPath!, "utf8")) as Listing;
  const written = Object.keys(after)
    .filter((p) => before[p] !== after[p])
    .sort();
  let unexpected = 0;
  for (const path of written) {
    const allowed = allow.some((a) => a.test(path));
    if (!allowed) unexpected++;
    console.log(
      `${allowed ? "allowed " : "WRITTEN "} ${before[path] === undefined ? "new    " : "changed"} ${path}`,
    );
  }
  console.log(`${written.length} files new or changed, ${unexpected} not allowed`);
  if (unexpected > 0) process.exit(1);
} else {
  console.error("Usage: files-outside.ts snapshot|compare ...");
  process.exit(2);
}
