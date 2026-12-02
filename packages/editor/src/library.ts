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
 * of its name or of its file's name, ignoring case. An empty query matches all.
 */
export function matchesSearch(doc: StoredDocument, name: string, query: string): boolean {
  const words = folded(query)
    .split(/\s+/)
    .filter((w) => w !== "");
  if (words.length === 0) return true;
  const haystack = `${folded(name)}\n${folded(doc.fileName ?? "")}`;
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
