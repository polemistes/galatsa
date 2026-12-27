// SPDX-License-Identifier: GPL-3.0-or-later

// Gathers a release's files and checks them (docs/adr/0046-release.md).
//
// Usage: node scripts/release-check.ts <artifacts folder> <release folder> <version>
//
// From the folder the release workflow downloaded its builds into, it takes
// every file a release has (the packages for Linux, the installers and
// portable editions for Windows and macOS, the web edition), names each with
// the version, writes SHA256SUMS, and checks them all: one of every kind is
// there, and inside each one that can be opened here (every
// archive but the disk image and the installer, whose content is that of the
// portable editions beside them) there is no secret, no file from outside the
// project, and no one's address but the maintainer's in the packages'
// metadata (P15). Runs on Linux with unzip, tar with zstd, dpkg-deb and
// rpm2cpio.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";

/**
 * What a release has: one file of each kind. The packages of map data have a
 * version of their own, and are the same in release after release until the data
 * changes (docs/adr/0081-map-data-in-the-editions.md).
 */
const KINDS: readonly { name: string; match: RegExp; ownVersion?: true }[] = [
  { name: "web edition", match: /-web\.zip$/ },
  { name: "Debian package", match: /^galatsa_.*\.deb$/ },
  { name: "Fedora package", match: /^galatsa-(?!map-data-).*\.rpm$/ },
  // makepkg also makes a galatsa-debug package (the debugging symbols): not released.
  { name: "Arch package", match: /^galatsa-(?!debug-|map-data-).*\.pkg\.tar\.zst$/ },
  {
    name: "map data for Debian",
    match: /^galatsa-map-data_.*\.deb$/,
    ownVersion: true,
  },
  {
    name: "map data for Fedora",
    match: /^galatsa-map-data-.*\.rpm$/,
    ownVersion: true,
  },
  {
    name: "map data for Arch",
    match: /^galatsa-map-data-.*\.pkg\.tar\.zst$/,
    ownVersion: true,
  },
  { name: "portable edition for Linux", match: /portable-linux-.*\.tar\.gz$/ },
  { name: "installer for Windows", match: /windows-.*-setup\.exe$/ },
  { name: "portable edition for Windows", match: /portable-windows-.*\.zip$/ },
  { name: "disk image for macOS", match: /\.dmg$/ },
  { name: "portable edition for macOS", match: /portable-macos-.*\.zip$/ },
];

/** Names no file in a release may have: secrets and what is the project's own, not the program's. */
const FORBIDDEN_NAMES = [
  /(^|\/)\.env(\.|$)/,
  /(^|\/)\.git(\/|$)/,
  /(^|\/)\.claude(\/|$)/,
  /(^|\/)plan\//,
  /(^|\/)CLAUDE\.md$/,
  /(^|\/)idenotat/,
  /(^|\/)\.npmrc$/,
  /(^|\/)id_(rsa|ed25519|ecdsa)/,
  /\.(pem|key|p12|pfx)$/,
];

/** Content no file may have: private keys and the tokens of the services the project uses. */
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-ant-[A-Za-z0-9-]{20,}\b/,
];

/** Files where the maintainer's name and address belong (P15). */
const METADATA = /(^|\/)(control|\.PKGINFO|PKGBUILD|galatsa(-map-data)?\.spec)$/;

function sh(command: string, args: string[], cwd?: string): string {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 30,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function walk(folder: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) out.push(...walk(path));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

/** The maintainer's address, read from the Debian package's control file. */
function maintainerAddress(root: string): string | null {
  const control = readFileSync(join(root, "apps/desktop/packaging/deb/control"), "utf8");
  return /^Maintainer: .*<([^>]+)>$/m.exec(control)?.[1] ?? null;
}

/** Unpacks an archive into `into`; false for a kind that is not opened here. */
function unpack(path: string, into: string): boolean {
  // Absolute: the Fedora package is unpacked from inside `into`.
  const file = resolve(path);
  mkdirSync(into, { recursive: true });
  if (file.endsWith(".zip")) sh("unzip", ["-q", "-o", file, "-d", into]);
  else if (file.endsWith(".tar.gz")) sh("tar", ["-xzf", file, "-C", into]);
  else if (file.endsWith(".pkg.tar.zst")) sh("tar", ["--zstd", "-xf", file, "-C", into]);
  else if (file.endsWith(".deb")) {
    sh("dpkg-deb", ["-x", file, into]);
    sh("dpkg-deb", ["-e", file, join(into, "DEBIAN")]);
  } else if (file.endsWith(".rpm"))
    execFileSync("sh", ["-c", `rpm2cpio "$1" | cpio -idm --quiet`, "sh", file], {
      cwd: into,
    });
  else return false;
  return true;
}

/** What is wrong with the files inside one release file. */
function inside(file: string, address: string | null): string[] {
  const problems: string[] = [];
  const into = mkdtempSync(join(tmpdir(), "galatsa-release-"));
  try {
    if (!unpack(file, into)) return [];
    for (const path of walk(into)) {
      const name = relative(into, path);
      if (FORBIDDEN_NAMES.some((re) => re.test(name)))
        problems.push(`${basename(file)}: ${name} does not belong in a release`);
      const text = readFileSync(path).toString("latin1");
      for (const re of SECRETS)
        if (re.test(text))
          problems.push(`${basename(file)}: ${name} holds what looks like a secret`);
      if (address !== null && text.includes(address) && !METADATA.test(name))
        problems.push(`${basename(file)}: ${name} holds the maintainer's address`);
    }
  } finally {
    rmSync(into, { recursive: true, force: true });
  }
  return problems;
}

function main(): void {
  const [from, to, version] = process.argv.slice(2);
  if (from === undefined || to === undefined || version === undefined) {
    console.error("Usage: node scripts/release-check.ts <artifacts> <release> <version>");
    process.exit(2);
  }
  const root = join(import.meta.dirname, "..");
  mkdirSync(to, { recursive: true });
  const problems: string[] = [];
  const taken: string[] = [];
  const files = walk(from).filter((path) => statSync(path).size > 0);
  for (const kind of KINDS) {
    const found = files.filter((path) => kind.match.test(basename(path)));
    if (found.length !== 1) {
      problems.push(`${kind.name}: ${found.length} files, not one`);
      continue;
    }
    const name =
      kind.ownVersion === true || basename(found[0]!).includes(version)
        ? basename(found[0]!)
        : basename(found[0]!).replace(/^galatsa[-_]?/, `galatsa-${version}-`);
    copyFileSync(found[0]!, join(to, name));
    taken.push(name);
  }
  const address = maintainerAddress(root);
  for (const name of taken) problems.push(...inside(join(to, name), address));
  const sums = taken
    .sort()
    .map((name) => {
      const hash = createHash("sha256")
        .update(readFileSync(join(to, name)))
        .digest("hex");
      return `${hash}  ${name}`;
    })
    .join("\n");
  writeFileSync(join(to, "SHA256SUMS"), `${sums}\n`);
  for (const name of taken) console.log(`  ${name}`);
  if (problems.length > 0) {
    console.error(`The release is not right:\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log(
    `Release check passed: ${taken.length} files of ${version}, with SHA256SUMS.`,
  );
}

main();
