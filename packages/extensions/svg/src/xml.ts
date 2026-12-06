// SPDX-License-Identifier: GPL-3.0-or-later

// A small XML reader for SVG files (docs/adr/0054-import-svg-and-pdf.md):
// elements, attributes, text and CDATA, into a tree. Our own rather than the
// browser's, so that an SVG reads the same in every engine and in the tests,
// which run without a browser.
//
// It reads what SVG files hold, not all of XML: a document type is skipped
// with its internal subset, and no entity is expanded but the five XML
// defines and character references. Nothing is ever loaded from elsewhere.
// It is lenient where browsers are strict (an unclosed element ends with
// its parent), since a drawing that shows as an image should also convert,
// and it never throws: what it cannot read ends the document there.

/** An element: its name as written (with any prefix), its attributes, its children. */
export interface XmlElement {
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlNode[];
}

export type XmlNode = XmlElement | string;

/** The deepest nesting read; deeper elements are left out. */
export const MAX_DEPTH = 256;
/** The most elements read; the rest of the document is left out. */
export const MAX_ELEMENTS = 200_000;

const ENTITIES: { readonly [name: string]: string } = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

/** Text with its entity and character references resolved; unknown ones kept as written. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (whole, ref: string) => {
      if (ref.startsWith("#")) {
        const code =
          ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : whole;
      }
      return Object.hasOwn(ENTITIES, ref) ? ENTITIES[ref]! : whole;
    },
  );
}

function isNameChar(c: string): boolean {
  return !/[\s/>=<"'?!]/.test(c);
}

/** The result of reading: the root element, and whether all of the text could be read. */
export interface XmlDocument {
  readonly root: XmlElement | null;
  /** False where the reader stopped early (a limit, or text it could not read). */
  readonly complete: boolean;
}

interface Building {
  name: string;
  attributes: Map<string, string>;
  children: XmlNode[];
}

/** Reads XML text into a tree. Never throws. */
export function parseXml(text: string): XmlDocument {
  let at = 0;
  let complete = true;
  let count = 0;
  const top: Building = { name: "", attributes: new Map(), children: [] };
  const stack: Building[] = [top];
  const length = text.length;
  // A byte order mark.
  if (text.charCodeAt(0) === 0xfeff) at = 1;

  const skipPast = (end: string): boolean => {
    const found = text.indexOf(end, at);
    if (found < 0) {
      at = length;
      return false;
    }
    at = found + end.length;
    return true;
  };

  const skipDoctype = (): void => {
    // "<!DOCTYPE" up to its ">", over a "[...]" internal subset.
    let depth = 0;
    while (at < length) {
      const c = text[at]!;
      if (c === '"' || c === "'") {
        const close = text.indexOf(c, at + 1);
        at = close < 0 ? length : close + 1;
        continue;
      }
      if (c === "[") depth++;
      else if (c === "]") depth--;
      else if (c === ">" && depth <= 0) {
        at++;
        return;
      }
      at++;
    }
  };

  while (at < length) {
    const lt = text.indexOf("<", at);
    const parent = stack[stack.length - 1]!;
    if (lt < 0) {
      if (stack.length > 1) parent.children.push(decodeEntities(text.slice(at)));
      break;
    }
    if (lt > at && stack.length > 1)
      parent.children.push(decodeEntities(text.slice(at, lt)));
    at = lt;
    if (text.startsWith("<!--", at)) {
      if (!skipPast("-->")) complete = false;
      continue;
    }
    if (text.startsWith("<![CDATA[", at)) {
      const end = text.indexOf("]]>", at + 9);
      const content = text.slice(at + 9, end < 0 ? length : end);
      if (stack.length > 1) parent.children.push(content);
      at = end < 0 ? length : end + 3;
      if (end < 0) complete = false;
      continue;
    }
    if (text.startsWith("<?", at)) {
      if (!skipPast("?>")) complete = false;
      continue;
    }
    if (text.startsWith("<!", at)) {
      at += 2;
      skipDoctype();
      continue;
    }
    if (text.startsWith("</", at)) {
      const end = text.indexOf(">", at);
      const name = text.slice(at + 2, end < 0 ? length : end).trim();
      at = end < 0 ? length : end + 1;
      // Up to the element it closes; one that is not open is passed over.
      const index = stack.map((b) => b.name).lastIndexOf(name);
      if (index > 0) close(stack, index);
      continue;
    }
    // A start tag.
    at++;
    let nameEnd = at;
    while (nameEnd < length && isNameChar(text[nameEnd]!)) nameEnd++;
    const name = text.slice(at, nameEnd);
    if (name === "") {
      // A "<" that starts no tag: kept as text.
      if (stack.length > 1) parent.children.push("<");
      continue;
    }
    at = nameEnd;
    const attributes = new Map<string, string>();
    let selfClosing = false;
    let ended = false;
    while (at < length) {
      while (at < length && /\s/.test(text[at]!)) at++;
      const c = text[at];
      if (c === ">") {
        at++;
        ended = true;
        break;
      }
      if (c === "/" && text[at + 1] === ">") {
        at += 2;
        selfClosing = true;
        ended = true;
        break;
      }
      let keyEnd = at;
      while (keyEnd < length && isNameChar(text[keyEnd]!)) keyEnd++;
      if (keyEnd === at) {
        // Something that is not an attribute: passed over.
        at++;
        continue;
      }
      const key = text.slice(at, keyEnd);
      at = keyEnd;
      while (at < length && /\s/.test(text[at]!)) at++;
      let value = "";
      if (text[at] === "=") {
        at++;
        while (at < length && /\s/.test(text[at]!)) at++;
        const quote = text[at];
        if (quote === '"' || quote === "'") {
          const close = text.indexOf(quote, at + 1);
          value = text.slice(at + 1, close < 0 ? length : close);
          at = close < 0 ? length : close + 1;
        } else {
          let valueEnd = at;
          while (valueEnd < length && !/[\s>]/.test(text[valueEnd]!)) valueEnd++;
          value = text.slice(at, valueEnd);
          at = valueEnd;
        }
      }
      // The first of an attribute given twice counts, as in browsers.
      if (!attributes.has(key)) attributes.set(key, decodeEntities(value));
    }
    if (!ended) {
      complete = false;
      break;
    }
    count++;
    if (count > MAX_ELEMENTS) {
      complete = false;
      break;
    }
    const element: Building = { name, attributes, children: [] };
    if (stack.length > MAX_DEPTH) {
      // Too deep: left out, with what is inside it.
      complete = false;
      if (!selfClosing) {
        const close = text.indexOf(`</${name}`, at);
        at = close < 0 ? length : close;
      }
      continue;
    }
    parent.children.push(element as XmlElement);
    if (!selfClosing) stack.push(element);
  }
  if (stack.length > 1) complete = false;
  const root = top.children.find((c): c is XmlElement => typeof c !== "string") ?? null;
  return { root, complete };
}

function close(stack: Building[], index: number): void {
  stack.length = index;
}

/** The element's name without its prefix ("svg:rect" is "rect"). */
export function localName(element: XmlElement): string {
  const colon = element.name.indexOf(":");
  return colon < 0 ? element.name : element.name.slice(colon + 1);
}

/** Whether the element is in a namespace of its own (a prefix other than "svg"), as an editor's. */
export function isForeign(element: XmlElement): boolean {
  const colon = element.name.indexOf(":");
  return colon >= 0 && element.name.slice(0, colon) !== "svg";
}

/** The element's text, its children's included, as written. */
export function textOf(node: XmlNode): string {
  if (typeof node === "string") return node;
  return node.children.map(textOf).join("");
}
