// SPDX-License-Identifier: GPL-3.0-or-later

// The two-week rule (L7) for the desktop app's Rust crates: every crate
// version in apps/desktop/src-tauri/Cargo.lock from crates.io was published at
// least two weeks ago, unless it is listed in scripts/lib/rust-release-age-
// exceptions.ts. The rules are those of the npm check (scripts/lib/release-
// age.ts).
//
// Publish times come from the crates.io API (one request per crate name, at
// most one a second, as crates.io's crawler policy asks:
// https://crates.io/data-access). A publish time never changes, so each one
// is cached in node_modules/.cache (ignored by git) and fetched once per
// machine.
//
// Usage: node scripts/check-rust-release-age.ts [--offline]
//
// --offline (or GALATSA_CHECK_OFFLINE=1) checks only cached times, locally;
// refused in CI. A distribution package build sets GALATSA_DISTRIBUTION_BUILD=1
// to skip it (L8: the rule covers what the project chooses, not what a
// distribution builds); refused in CI.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ciReason, isOn } from "./lib/ci.ts";
import { evaluateAges } from "./lib/release-age.ts";
import { RUST_RELEASE_AGE_EXCEPTIONS } from "./lib/rust-release-age-exceptions.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lockPath = join(root, "apps/desktop/src-tauri/Cargo.lock");
const cachePath = join(root, "node_modules/.cache/galatsa-rust-release-age.json");
const USER_AGENT = "galatsa-release-age-check (https://github.com/polemistes/galatsa)";
const CRATES_IO = "registry+https://github.com/rust-lang/crates.io-index";

const ci = ciReason(process.env);
if (isOn(process.env["GALATSA_DISTRIBUTION_BUILD"])) {
  if (ci !== undefined) {
    console.error(`GALATSA_DISTRIBUTION_BUILD is refused in CI (${ci}).`);
    process.exit(1);
  }
  console.log("Rust release-age check skipped: a distribution package build.");
  process.exit(0);
}
const offline =
  process.argv.includes("--offline") || isOn(process.env["GALATSA_CHECK_OFFLINE"]);
if (offline && ci !== undefined) {
  console.error(`The offline mode is refused in CI (${ci}).`);
  process.exit(1);
}

/** "name@version" of every crates.io package in Cargo.lock. */
function lockedCrates(): Set<string> {
  const ids = new Set<string>();
  for (const block of readFileSync(lockPath, "utf8").split("[[package]]").slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    const source = /^source = "([^"]+)"/m.exec(block)?.[1];
    if (name && version && source === CRATES_IO) ids.add(`${name}@${version}`);
  }
  return ids;
}

function readCache(): Map<string, string> {
  if (!existsSync(cachePath)) return new Map();
  try {
    const data = JSON.parse(readFileSync(cachePath, "utf8")) as {
      times?: Record<string, string>;
    };
    return new Map(Object.entries(data.times ?? {}));
  } catch {
    return new Map();
  }
}

function writeCache(times: Map<string, string>): void {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    const sorted = Object.fromEntries([...times].sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(cachePath, `${JSON.stringify({ times: sorted }, null, 2)}\n`);
  } catch (error) {
    console.warn(`Rust release-age check could not write its cache: ${String(error)}`);
  }
}

/** Every version's publish time of one crate, from crates.io. */
async function fetchCrate(name: string): Promise<Map<string, string>> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(
      `https://crates.io/api/v1/crates/${encodeURIComponent(name)}/versions?per_page=100`,
      { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } },
    );
    if (response.ok) {
      const data = (await response.json()) as {
        versions?: { num: string; created_at: string }[];
      };
      return new Map((data.versions ?? []).map((v) => [v.num, v.created_at]));
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 4) {
      await new Promise((done) => setTimeout(done, 2000 * (attempt + 1)));
      continue;
    }
    throw new Error(`crates.io answered ${response.status} for ${name}`);
  }
}

const ids = lockedCrates();
const cache = readCache();
const times = new Map<string, string>();
const missing = new Map<string, string[]>();
for (const id of ids) {
  const cached = cache.get(id);
  if (cached !== undefined) times.set(id, cached);
  else {
    const at = id.lastIndexOf("@");
    const name = id.slice(0, at);
    missing.set(name, [...(missing.get(name) ?? []), id.slice(at + 1)]);
  }
}

let fetched = 0;
if (missing.size > 0 && offline) {
  console.warn(`Offline: ${missing.size} crates not in the cache were not checked.`);
} else {
  for (const [name, versions] of missing) {
    const all = await fetchCrate(name);
    for (const version of versions) {
      const published = all.get(version);
      if (published === undefined) {
        // More than a hundred versions newer: the version is old.
        console.warn(
          `${name}@${version}: not among the latest 100 versions; counted as old.`,
        );
        times.set(`${name}@${version}`, "1970-01-01T00:00:00Z");
      } else times.set(`${name}@${version}`, published);
      cache.set(`${name}@${version}`, times.get(`${name}@${version}`)!);
    }
    fetched++;
    writeCache(cache);
    await new Promise((done) => setTimeout(done, 1000));
  }
}

const result = evaluateAges(ids, times, new Date(), RUST_RELEASE_AGE_EXCEPTIONS);
for (const problem of result.problems) console.error(problem);
for (const id of result.removable)
  console.warn(`The exception for ${id} is old enough now; remove it.`);
for (const p of result.excepted) console.log(`Excepted: ${p.id}, ${p.ageDays} days old.`);
if (result.young.length > 0 || result.problems.length > 0) {
  for (const p of result.young)
    console.error(
      `${p.id} was published ${p.published} (${p.ageDays} days ago): younger than two weeks.`,
    );
  process.exit(1);
}
console.log(
  `Rust release-age check passed: ${ids.size} crate versions are at least 14 days old (${fetched} crates fetched from crates.io, the rest from the cache).`,
);
