// SPDX-License-Identifier: GPL-3.0-or-later

// What a program wrote outside its own folder: a list of the files under
// some folders before it runs, and the files that are new or changed after.
// Used by the tests of the portable editions on Windows and macOS. Their home
// folders are busy (the system writes there all the time), so only the files
// that are the program's own count: those whose path matches an --own
// pattern (its name, its identifier). The rest are counted, and listed with
// --all.
//
// Usage:
//   node scripts/files-outside.ts snapshot <list.json> <folder>... [--skip <folder>]...
//   node scripts/files-outside.ts compare <before.json> <after.json> --own <regex>...
//       [--allow <regex>]... [--all]
//
// compare fails if a new or changed file matches an --own pattern and no
// --allow pattern (what the system itself keeps under the program's name) (matched,
// ignoring case, against the path below the listed folder, with / as the
// separator). Folders it
// cannot read are passed over.

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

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

/** Lists the files under `folder` as "<root> | <path below root>". */
function list(root: string, folder: string, skip: Set<string>, into: Listing) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (skip.has(resolve(path))) continue;
    if (entry.isDirectory()) list(root, path, skip, into);
    else if (entry.isFile()) {
      try {
        const s = statSync(path);
        const below = relative(root, path).replaceAll("\\", "/");
        into[`${root.replaceAll("\\", "/")} | ${below}`] = `${s.size}:${s.mtimeMs}`;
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
  for (const folder of folders) list(folder, folder, skip, listing);
  writeFileSync(out!, JSON.stringify(listing));
  console.log(`${Object.keys(listing).length} files listed`);
} else if (command === "compare") {
  const [beforePath, afterPath] = plain(rest);
  const own = flags(rest, "--own").map((p) => new RegExp(p, "i"));
  if (own.length === 0) {
    console.error("compare needs at least one --own pattern");
    process.exit(2);
  }
  const all = rest.includes("--all");
  const before = JSON.parse(readFileSync(beforePath!, "utf8")) as Listing;
  const after = JSON.parse(readFileSync(afterPath!, "utf8")) as Listing;
  const written = Object.keys(after)
    .filter((p) => before[p] !== after[p])
    .sort();
  // Only the part below the listed folder: the folders' own names may
  // contain the program's.
  const below = (p: string) => p.slice(p.indexOf(" | ") + 3);
  const allow = flags(rest, "--allow").map((p) => new RegExp(p));
  const named = written.filter((p) => own.some((o) => o.test(below(p))));
  const allowed = named.filter((p) => allow.some((a) => a.test(below(p))));
  const mine = named.filter((p) => !allowed.includes(p));
  for (const path of written) {
    const kind = mine.includes(path)
      ? "OWN    "
      : allowed.includes(path)
        ? "allowed"
        : "system ";
    if (kind !== "system " || all)
      console.log(
        `${kind} ${before[path] === undefined ? "new    " : "changed"} ${path}`,
      );
  }
  console.log(
    `${written.length} files new or changed: ${mine.length} the program's own, ${allowed.length} allowed, ${written.length - named.length} by the system`,
  );
  if (mine.length > 0) process.exit(1);
} else {
  console.error("Usage: files-outside.ts snapshot|compare ...");
  process.exit(2);
}
