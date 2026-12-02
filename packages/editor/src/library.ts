// SPDX-License-Identifier: GPL-3.0-or-later

// What the start page ("My presentations", docs/adr/0033-library.md) says of
// each stored presentation: its name, whether it is saved to a file, and
// whether it matches a search. The page itself is ui/LibraryPage.svelte.

import type { StoredDocument } from "@galatsa/storage";

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The name a presentation is shown by: its title, else its file's name, else "Untitled presentation". */
export function displayName(doc: StoredDocument, t: Translate): string {
  const title = doc.title.trim();
  if (title !== "") return title;
  if (doc.fileName !== null && doc.fileName.trim() !== "") return doc.fileName;
  return t("editor:document.untitled");
}

/** Text compared by the search: lower case, without surrounding space. */
function folded(text: string): string {
  return text.trim().toLocaleLowerCase();
}

/**
 * True if a presentation matches the search: every word of the query is part
 * of its name, its file's name, its folder or one of its tags, ignoring case.
 * An empty query matches all.
 */
export function matchesSearch(doc: StoredDocument, name: string, query: string): boolean {
  const words = folded(query)
    .split(/\s+/)
    .filter((w) => w !== "");
  if (words.length === 0) return true;
  const haystack = [name, doc.fileName ?? "", doc.folder, ...doc.tags]
    .map(folded)
    .join("\n");
  return words.every((word) => haystack.includes(word));
}

/** Whether a presentation is in a file: a message key of the editor and its values. */
export function fileState(doc: StoredDocument): {
  readonly key: string;
  readonly values?: Record<string, string | number>;
} {
  if (doc.fileName === null) return { key: "editor:library.file.none" };
  if (doc.savedToFileAt === null) {
    return doc.downloadedAt !== null
      ? {
          key: "editor:library.file.downloaded",
          values: { name: doc.fileName, when: doc.downloadedAt },
        }
      : { key: "editor:library.file.none" };
  }
  return doc.unsavedToFile
    ? { key: "editor:library.file.unsaved", values: { name: doc.fileName } }
    : { key: "editor:library.file.saved", values: { name: doc.fileName } };
}

/** The folders the presentations are in, sorted by name. */
export function foldersOf(docs: readonly StoredDocument[]): string[] {
  return [...new Set(docs.map((d) => d.folder).filter((f) => f !== ""))].sort((a, b) =>
    a.localeCompare(b),
  );
}

/** The tags the presentations have, sorted by name, each once (ignoring case). */
export function tagsOf(docs: readonly StoredDocument[]): string[] {
  const seen = new Map<string, string>();
  for (const doc of docs)
    for (const tag of doc.tags)
      if (!seen.has(tag.toLocaleLowerCase())) seen.set(tag.toLocaleLowerCase(), tag);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/**
 * Which folder the start page shows: every presentation (null), those
 * without a folder (""), or one folder's.
 */
export type FolderFilter = string | null;

/** True if a presentation is in the folder chosen and has the tag chosen (none: any). */
export function matchesFilter(
  doc: StoredDocument,
  folder: FolderFilter,
  tag: string | null,
): boolean {
  if (folder !== null && doc.folder !== folder) return false;
  if (tag !== null && !doc.tags.some((t) => folded(t) === folded(tag))) return false;
  return true;
}

/** Tags typed as text: separated by commas. */
export function parseTags(text: string): string[] {
  return text
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t !== "");
}
