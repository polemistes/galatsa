# 0046 The release run

- Status: proposed
- Date: 2026-12-02
- Code: `.github/workflows/release.yml`; `scripts/version.ts`, `scripts/release-check.ts`, `scripts/release.ts` (`pnpm release`); `workflow_call` and the version read from `package.json` in `linux-packages.yml` and `desktop-packages.yml`; the version in `package.json`, read by `apps/desktop/src-tauri/tauri.conf.json`

## Context

F2-13 asks for one command, and one workflow on GitHub, that from a tagged version builds every package, the web edition and checksums; the version written in one place; the licence notices of everything that comes with the program in the packages; and a run that stops with the builds as attachments: nothing is uploaded without the user's go-ahead. Not here: the first release itself, which freezes file format 1 (D13) and is the user's decision. Approved when a trial tag gives every package, and none of them holds secrets, personal information, or files from outside the project.

## Decision

- **The version** is written in the root `package.json`. The desktop app reads it from there (Tauri takes "a semver version number or a path to a `package.json` file" as the app's version: `tauri-utils` 2, `config.rs`), and so do the Linux package jobs (Debian, Fedora, Arch, the portable edition) and the release run. Two copies cannot read a file: the Rust crate's `Cargo.toml` and the Arch `PKGBUILD` in the repository. `node scripts/version.ts --set 0.2.0` sets all three, and `pnpm check` fails while they differ (`check:version`).
- **The release run** (`release.yml`) runs on a tag `v*`, or by hand with the tag to build as, which needs no tag in the repository (a trial is the same run). It checks that the tag is `v` and the version, then builds every package by calling the workflows that build and test them (`linux-packages.yml`: Debian, Fedora and Arch packages installed and checked in clean containers, the portable edition; `desktop-packages.yml`: the Windows installer and portable edition, the macOS disk image and portable edition, installed and checked on clean machines), and the web edition (the site's build, zipped, with the licence). The last job gathers one file of each kind, names each with the version, writes `SHA256SUMS`, checks them (below), and keeps them as the run's artifact `galatsa-<version>` for 90 days. It publishes nothing: its token can only read.
- **The check** (`release-check.ts`) opens every file it can on Linux (the archives, the Debian, Fedora and Arch packages; the disk image and the installer hold what the portable editions beside them hold) and fails if one of the kinds is missing or doubled (nine, and since [0081](0081-map-data-in-the-editions.md) the three packages of map data, which have a version of their own); if a file inside has a name that is a secret or the project's own (`.env`, keys, `.git`, `.claude`, `plan/`, `CLAUDE.md`, the users' note); if a file holds a private key or a token of the services the project uses; or if a file holds the maintainer's address outside the packages' metadata (`control`, `.PKGINFO`, `PKGBUILD`, the spec), where it is by the users' decision (P15). The address is read from the Debian control file when the check runs, not written in the script.
- **The licence notices**: the web build already gathers the licences of every package it bundles (`apps/web/dist/licenses`, F2-02); the packages and portable editions carry that folder, and the release run checks that every package is there with it, as the package jobs do.
- **One command**: `pnpm release [v0.2.0]` checks the tag against the version, starts the release run on GitHub for it, waits, and downloads the files into `release/galatsa-<version>/` (ignored by git). It needs the GitHub CLI.

A release published from the artifact (the release on GitHub, the web edition's site, the packages' own places) is the user's decision, as `CLAUDE.md` says.

## Known limitations

- The disk image and the installer are checked through the portable editions built from the same files, not opened themselves.
- The check looks for the token formats of the services in use (GitHub, Anthropic, AWS) and private keys; a secret of another form would pass.
- The run takes as long as the slowest package (the macOS job, which sometimes waits for a machine at GitHub).

## Tests

- `pnpm check` runs `check:version`.
- A trial run by hand on `main` with the tag `v0.1.0` (the approval).
