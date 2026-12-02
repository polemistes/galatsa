// SPDX-License-Identifier: GPL-3.0-or-later

// The release in one command (docs/adr/0046-release.md):
//
//   pnpm release [v0.2.0] [--ref <branch>]
//
// Checks that the tag is the version in package.json, starts the release
// workflow on GitHub for it (by hand, so no tag needs to exist yet: a trial
// is the same run), waits for it, and downloads the release's files into
// release/galatsa-<version>/. It publishes nothing: the files stay on this
// machine and as the run's artifact. Needs the GitHub CLI (gh), signed in.

import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { version } from "./version.ts";

function gh(args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8" }).trim();
}

const args = process.argv.slice(2);
const refAt = args.indexOf("--ref");
const ref =
  refAt >= 0
    ? args[refAt + 1]
    : gh(["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"]);
const v = version();
const tag = args.find((a, i) => !a.startsWith("--") && i !== refAt + 1) ?? `v${v}`;
if (tag !== `v${v}`) {
  console.error(
    `The tag ${tag} is not v${v} (package.json). Set the version with node scripts/version.ts --set.`,
  );
  process.exit(1);
}

const before = gh([
  "run",
  "list",
  "--workflow",
  "release.yml",
  "--limit",
  "1",
  "--json",
  "databaseId",
  "-q",
  ".[0].databaseId",
]);
gh(["workflow", "run", "release.yml", "--ref", ref!, "-f", `tag=${tag}`]);
console.log(`Started the release of ${tag} on ${ref}; waiting for the run …`);
let id = before;
for (let i = 0; i < 60 && id === before; i++) {
  spawnSync("sleep", ["5"]);
  id = gh([
    "run",
    "list",
    "--workflow",
    "release.yml",
    "--limit",
    "1",
    "--json",
    "databaseId",
    "-q",
    ".[0].databaseId",
  ]);
}
if (id === before || id === "") {
  console.error("The run did not start.");
  process.exit(1);
}
const watched = spawnSync("gh", ["run", "watch", id, "--exit-status"], {
  stdio: "inherit",
});
if (watched.status !== 0) {
  console.error(`The release run failed: gh run view ${id} --log-failed`);
  process.exit(1);
}
const into = join(import.meta.dirname, "..", "release");
gh(["run", "download", id, "--name", `galatsa-${v}`, "--dir", into]);
console.log(`The release's files are in ${join(into, `galatsa-${v}`)}.`);
