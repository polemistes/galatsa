// SPDX-License-Identifier: GPL-3.0-or-later

// Fetches the source files that are not in the repository, and checks every one of them
// against the size and the SHA-256 written in sources/sources.json, also when it is
// there from before. What is downloaded is foreign content: each file lies in a folder
// of its own, outside git, and is only read as data.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface SourceFile {
  readonly name: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface SourceCollection<File extends SourceFile = SourceFile> {
  readonly name: string;
  readonly version: string;
  /** Files are fetched from here; the file's name comes after it. */
  readonly address: string;
  readonly license: string;
  readonly licenseAddress: string;
  readonly files: readonly File[];
}

/** A generic name without any contact details: the sources need not know who we are. */
export const USER_AGENT = "map-data-build/1.0";

export const digest = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** The bytes at an address. Throws when it answers anything but them. */
export async function fetchBytes(address: string): Promise<Uint8Array> {
  const response = await fetch(address, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error(`${address} answered ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
}

export class Downloads<File extends SourceFile = SourceFile> {
  readonly #folder: string;
  readonly #collection: SourceCollection<File>;
  readonly #get: (file: File, address: string) => Promise<Uint8Array>;

  /** `get` is for a collection whose files are not simply at their address. */
  constructor(
    folder: string,
    collection: SourceCollection<File>,
    get = (_file: File, address: string): Promise<Uint8Array> => fetchBytes(address),
  ) {
    this.#folder = folder;
    this.#collection = collection;
    this.#get = get;
  }

  /** The text of a source file. Throws when it is not the file it should be. */
  async text(name: string): Promise<string> {
    return new TextDecoder().decode(await this.bytes(name));
  }

  /** A source file. Throws when it is not the file it should be. */
  async bytes(name: string): Promise<Uint8Array> {
    const file = this.#collection.files.find((entry) => entry.name === name);
    if (!file) throw new Error(`${name} is not in sources.json.`);
    const folder = join(this.#folder, file.sha256.slice(0, 16));
    const path = join(folder, name);
    if (!existsSync(path)) await this.#fetch(file, folder, path);
    const bytes = await readFile(path);
    this.#check(file, bytes, path);
    return bytes;
  }

  async #fetch(file: File, folder: string, path: string): Promise<void> {
    const address = this.#collection.address + file.name;
    console.log(`  fetching ${address}`);
    const bytes = await this.#get(file, address);
    this.#check(file, bytes, address);
    await mkdir(folder, { recursive: true });
    await writeFile(`${path}.part`, bytes);
    await rename(`${path}.part`, path);
  }

  #check(file: SourceFile, bytes: Uint8Array, from: string): void {
    const found = digest(bytes);
    if (found !== file.sha256 || bytes.length !== file.bytes) {
      throw new Error(
        `${from} is not the file sources.json describes: ` +
          `${bytes.length} bytes with SHA-256 ${found}, not ${file.bytes} with ${file.sha256}.`,
      );
    }
  }
}
