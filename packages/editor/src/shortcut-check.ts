// SPDX-License-Identifier: GPL-3.0-or-later
// i18n-ignore-file: messages for developers in test failures; nothing here is shown to users

// The check of the program's default shortcuts (docs/adr/0026). It finds:
//
// - two targets (commands, tools, the editor's own keys) with the same
//   shortcut, also where they are only the same on one platform (Ctrl+Z and
//   Mod+Z on Windows and Linux);
// - a key press that, on a US or Norwegian keyboard, on Windows, Linux or
//   macOS, could stand for two targets (the keymap would take the first, and
//   the other would never be reached with that press);
// - a target with a shortcut that no key press reaches on one of those
//   keyboards;
// - a shortcut the browser takes: one Firefox or Chromium keeps for
//   itself whatever the page does (new window, close tab), or one it uses
//   that the program has not chosen to take over on purpose (the list of
//   overrides below, each with why); and Alt with a letter or a digit on
//   Windows and Linux, which opens Firefox's menus (the letters depend on
//   the language) or picks a tab (E10).
//
// Key presses are simulated with a model of the keyboards (`LAYOUTS`): which
// character each key gives with Shift, AltGr or Option. The model covers the
// keys shortcuts use (letters, digits, punctuation, the named keys); it was
// written from memory of the layouts and is marked so in the ADR.
//
// Plain functions over plain values, tested in Node.

import { normalizeShortcut, type Mode, type Shortcut } from "@galatsa/extension-api";
import { PLAYER_KEYS } from "@galatsa/player";
import { allowedWhileEditing } from "./text-edit.ts";
import {
  platformShortcut,
  shortcutCandidates,
  type KeyInput,
  type Platform,
} from "./keymap.ts";

/** A default shortcut and what it reaches. */
export interface KeyBinding {
  readonly shortcut: Shortcut;
  /** A command or tool id, or a name of the editor's own key ("editor:hand"). */
  readonly target: string;
  /**
   * Where the key is read: keys of different contexts never meet ("canvas"
   * for the editor in a mode, "presentation" for the player).
   */
  readonly context: string;
  /**
   * Read by code of its own, not through the keyboard map (the player's
   * keys): only the browser's keys are checked for it.
   */
  readonly own?: boolean;
  /**
   * A tool's own key, which the tool takes before the keyboard map
   * (`TOOL_KEYS`): the keyboard map's targets it takes on purpose. It is
   * checked against the map's keys and the browser's, not pressed.
   */
  readonly shadows?: readonly string[];
}

export type ShortcutProblem =
  | {
      readonly kind: "invalid";
      readonly shortcut: string;
      readonly target: string;
    }
  | {
      readonly kind: "duplicate";
      readonly context: string;
      readonly platform: "pc" | "mac";
      readonly shortcut: Shortcut;
      readonly targets: readonly [string, string];
    }
  | {
      readonly kind: "ambiguous";
      readonly context: string;
      readonly layout: string;
      /** The press, as "Ctrl+Shift+key (code)". */
      readonly press: string;
      readonly targets: readonly string[];
    }
  | {
      readonly kind: "unreachable";
      readonly context: string;
      readonly layout: string;
      readonly target: string;
    }
  | {
      readonly kind: "browser";
      readonly platform: "pc" | "mac";
      readonly shortcut: Shortcut;
      readonly target: string;
      /** What the browser does with it. */
      readonly what: string;
      /** The browser keeps it whatever the page does. */
      readonly reserved: boolean;
    }
  | {
      readonly kind: "alt";
      readonly shortcut: Shortcut;
      readonly target: string;
    };

// ---------------------------------------------------------------------------
// The browsers' keys
// ---------------------------------------------------------------------------

/** A key Firefox or Chromium uses, as a shortcut ("Mod" is Ctrl, or Cmd on macOS). */
export interface BrowserKey {
  readonly shortcut: string;
  /** Where it is the browser's: Windows and Linux ("pc"), macOS, or both. */
  readonly on: "pc" | "mac" | "both";
  /** Firefox and Chromium keep it, whatever the page does (they never send it to the page). */
  readonly reserved: boolean;
  readonly what: string;
}

/**
 * Keys of Firefox and Chromium. Sources: Chrome's list of keyboard shortcuts
 * (support.google.com/chrome/answer/157179) and Firefox's key definitions
 * (browser/base/content/browser-sets.inc, whose `reserved="true"` marks the
 * keys a page cannot take). The letters of Firefox's keys are in its
 * translations, and are written here from memory; see docs/adr/0026.
 */
export const BROWSER_KEYS: readonly BrowserKey[] = [
  // Kept by the browsers.
  { shortcut: "Mod+n", on: "both", reserved: true, what: "new window" },
  { shortcut: "Mod+t", on: "both", reserved: true, what: "new tab" },
  { shortcut: "Mod+w", on: "both", reserved: true, what: "close the tab" },
  { shortcut: "Mod+q", on: "both", reserved: true, what: "quit (Firefox)" },
  { shortcut: "Mod+Shift+n", on: "both", reserved: true, what: "new private window" },
  { shortcut: "Mod+Shift+t", on: "both", reserved: true, what: "reopen a closed tab" },
  { shortcut: "Mod+Shift+w", on: "both", reserved: true, what: "close the window" },
  {
    shortcut: "Mod+Shift+p",
    on: "both",
    reserved: true,
    what: "new private window (Firefox)",
  },
  { shortcut: "Mod+Shift+q", on: "pc", reserved: true, what: "quit" },
  { shortcut: "Ctrl+Tab", on: "both", reserved: true, what: "next tab" },
  { shortcut: "Ctrl+Shift+Tab", on: "both", reserved: true, what: "previous tab" },
  { shortcut: "Mod+PageUp", on: "pc", reserved: true, what: "previous tab" },
  { shortcut: "Mod+PageDown", on: "pc", reserved: true, what: "next tab" },
  { shortcut: "F11", on: "pc", reserved: true, what: "full screen" },
  // Used by the browsers; a page may take them.
  {
    shortcut: "Mod+Shift+a",
    on: "both",
    reserved: false,
    what: "add-ons (Firefox), tab search (Chromium)",
  },
  { shortcut: "Mod+Shift+b", on: "both", reserved: false, what: "bookmarks toolbar" },
  { shortcut: "Mod+Shift+c", on: "both", reserved: false, what: "developer tools" },
  { shortcut: "Mod+Shift+d", on: "both", reserved: false, what: "bookmark all tabs" },
  {
    shortcut: "Mod+Shift+e",
    on: "both",
    reserved: false,
    what: "network monitor (Firefox)",
  },
  { shortcut: "Mod+Shift+g", on: "both", reserved: false, what: "find previous" },
  { shortcut: "Mod+Shift+h", on: "both", reserved: false, what: "history" },
  { shortcut: "Mod+Shift+i", on: "both", reserved: false, what: "developer tools" },
  {
    shortcut: "Mod+Shift+j",
    on: "both",
    reserved: false,
    what: "developer tools, downloads",
  },
  { shortcut: "Mod+Shift+k", on: "both", reserved: false, what: "web console (Firefox)" },
  {
    shortcut: "Mod+Shift+m",
    on: "both",
    reserved: false,
    what: "switch user (Chromium), responsive view (Firefox)",
  },
  { shortcut: "Mod+Shift+o", on: "both", reserved: false, what: "bookmarks" },
  {
    shortcut: "Mod+Shift+r",
    on: "both",
    reserved: false,
    what: "reload without the cache",
  },
  { shortcut: "Mod+Shift+s", on: "both", reserved: false, what: "screenshot (Firefox)" },
  {
    shortcut: "Mod+Shift+x",
    on: "pc",
    reserved: false,
    what: "text direction (Firefox)",
  },
  {
    shortcut: "Mod+Shift+y",
    on: "pc",
    reserved: false,
    what: "downloads (Firefox on Linux)",
  },
  {
    shortcut: "Mod+Shift+Delete",
    on: "pc",
    reserved: false,
    what: "clear browsing data",
  },
  {
    shortcut: "Mod+Shift+Backspace",
    on: "mac",
    reserved: false,
    what: "clear browsing data",
  },
  {
    shortcut: "Mod+Shift+]",
    on: "both",
    reserved: false,
    what: "picture-in-picture (Firefox), next tab (macOS)",
  },
  { shortcut: "Mod+Shift+[", on: "mac", reserved: false, what: "previous tab" },
  { shortcut: "Mod+Shift+z", on: "both", reserved: false, what: "redo" },
  { shortcut: "Mod+a", on: "both", reserved: false, what: "select all" },
  { shortcut: "Mod+b", on: "both", reserved: false, what: "bookmarks sidebar (Firefox)" },
  { shortcut: "Mod+c", on: "both", reserved: false, what: "copy" },
  { shortcut: "Mod+d", on: "both", reserved: false, what: "bookmark the page" },
  { shortcut: "Mod+e", on: "both", reserved: false, what: "search" },
  { shortcut: "Mod+f", on: "both", reserved: false, what: "find" },
  { shortcut: "Mod+g", on: "both", reserved: false, what: "find next" },
  { shortcut: "Mod+h", on: "both", reserved: false, what: "history" },
  { shortcut: "Mod+i", on: "both", reserved: false, what: "page info (Firefox)" },
  { shortcut: "Mod+j", on: "both", reserved: false, what: "downloads" },
  { shortcut: "Mod+k", on: "both", reserved: false, what: "search from the address bar" },
  { shortcut: "Mod+l", on: "both", reserved: false, what: "address bar" },
  { shortcut: "Mod+o", on: "both", reserved: false, what: "open a file" },
  { shortcut: "Mod+p", on: "both", reserved: false, what: "print" },
  { shortcut: "Mod+r", on: "both", reserved: false, what: "reload" },
  { shortcut: "Mod+s", on: "both", reserved: false, what: "save the page" },
  { shortcut: "Mod+u", on: "both", reserved: false, what: "page source" },
  { shortcut: "Mod+v", on: "both", reserved: false, what: "paste" },
  { shortcut: "Mod+x", on: "both", reserved: false, what: "cut" },
  {
    shortcut: "Mod+y",
    on: "pc",
    reserved: false,
    what: "redo, history (Firefox on Windows)",
  },
  { shortcut: "Mod+z", on: "both", reserved: false, what: "undo" },
  {
    shortcut: "Mod+[",
    on: "both",
    reserved: false,
    what: "back (Firefox on Linux, macOS)",
  },
  {
    shortcut: "Mod+]",
    on: "both",
    reserved: false,
    what: "forward (Firefox on Linux, macOS)",
  },
  { shortcut: "Mod+0", on: "both", reserved: false, what: "page zoom" },
  { shortcut: "Mod+-", on: "both", reserved: false, what: "page zoom" },
  { shortcut: "Mod+=", on: "both", reserved: false, what: "page zoom" },
  { shortcut: "Mod++", on: "both", reserved: false, what: "page zoom" },
  { shortcut: "Mod+Shift++", on: "both", reserved: false, what: "page zoom" },
  ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit): BrowserKey => ({
    shortcut: `Mod+${digit}`,
    on: "both",
    reserved: false,
    what: "go to a tab",
  })),
  { shortcut: "Mod+F4", on: "pc", reserved: false, what: "close the tab" },
  { shortcut: "Mod+F5", on: "pc", reserved: false, what: "reload" },
  { shortcut: "Alt+F4", on: "pc", reserved: true, what: "close the window" },
  { shortcut: "Alt+ArrowLeft", on: "pc", reserved: false, what: "back" },
  { shortcut: "Alt+ArrowRight", on: "pc", reserved: false, what: "forward" },
  { shortcut: "Alt+Home", on: "pc", reserved: false, what: "home page" },
  { shortcut: "Mod+ArrowLeft", on: "mac", reserved: false, what: "back (Firefox)" },
  { shortcut: "Mod+ArrowRight", on: "mac", reserved: false, what: "forward (Firefox)" },
  { shortcut: "F1", on: "pc", reserved: false, what: "help" },
  { shortcut: "F3", on: "pc", reserved: false, what: "find next" },
  { shortcut: "Shift+F3", on: "pc", reserved: false, what: "find previous" },
  { shortcut: "F5", on: "pc", reserved: false, what: "reload" },
  { shortcut: "Shift+F5", on: "pc", reserved: false, what: "reload without the cache" },
  { shortcut: "F6", on: "pc", reserved: false, what: "address bar" },
  { shortcut: "F7", on: "pc", reserved: false, what: "caret browsing" },
  { shortcut: "F10", on: "pc", reserved: false, what: "menu bar" },
  { shortcut: "F12", on: "pc", reserved: false, what: "developer tools" },
  { shortcut: "/", on: "both", reserved: false, what: "quick find (Firefox)" },
  { shortcut: "'", on: "both", reserved: false, what: "quick find in links (Firefox)" },
];

/** A browser key the program takes on purpose, and why. */
export interface Override {
  readonly shortcut: string;
  readonly why: string;
}

/**
 * The browser keys the program's defaults take over on purpose. A new
 * default on a key of `BROWSER_KEYS` fails the check until it is added here
 * with a reason; keys the browsers keep cannot be added.
 */
export const OVERRIDES: readonly Override[] = [
  ...["Mod+z", "Mod+Shift+z", "Mod+y", "Mod+a", "Mod+c", "Mod+v", "Mod+x"].map(
    (shortcut): Override => ({ shortcut, why: "the same as the browser's editing keys" }),
  ),
  { shortcut: "Mod+d", why: "duplicate, as in drawing programs" },
  { shortcut: "Mod+Shift+g", why: "ungroup, as in drawing programs (Mod+G groups)" },
  { shortcut: "Mod+g", why: "group, as in drawing programs" },
  { shortcut: "Mod+b", why: "bold, as in word processors" },
  { shortcut: "Mod+i", why: "italic, as in word processors" },
  { shortcut: "Mod+u", why: "underline, as in word processors" },
  { shortcut: "Mod+k", why: "the command search, as in many programs in a browser" },
  { shortcut: "Mod+s", why: "saves the presentation as a file instead of the web page" },
  ...["Mod+0", "Mod+-", "Mod+=", "Mod++", "Mod+Shift++"].map((shortcut): Override => ({
    shortcut,
    why: "zooms the canvas instead of the page",
  })),
  ...["Mod+[", "Mod+]", "Mod+Shift+[", "Mod+Shift+]"].map((shortcut): Override => ({
    shortcut,
    why: "the stacking order, as in drawing programs",
  })),
  {
    shortcut: "F1",
    why: "opens the program's quick guide, as help does in most programs",
  },
  { shortcut: "F5", why: "presents, as in presentation programs" },
  {
    shortcut: "Shift+F5",
    why: "presents from the chosen slide, as in presentation programs",
  },
];

// ---------------------------------------------------------------------------
// The keyboards
// ---------------------------------------------------------------------------

/** What a key gives: its character (or "Dead"), plain, with Shift, with AltGr or Option, with both. */
interface KeyChars {
  readonly plain: string;
  readonly shift: string;
  readonly alt?: string;
  readonly shiftAlt?: string;
}

/** A keyboard layout on a platform, as a table from key codes to characters. */
export interface Layout {
  readonly name: string;
  readonly platform: Platform;
  /** Whether it has an AltGr key (Windows and Linux). */
  readonly altGr: boolean;
  readonly keys: { readonly [code: string]: KeyChars };
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** Option with a letter on macOS: a character that is not that letter (Option+Z is Ω). */
function optionChar(index: number, shift: boolean): string {
  return String.fromCodePoint((shift ? 0x2260 : 0x2200) + index);
}

function letters(
  mac: boolean,
  altGr: { readonly [letter: string]: string } = {},
): { [code: string]: KeyChars } {
  const out: { [code: string]: KeyChars } = {};
  [...LETTERS].forEach((letter, i) => {
    const alt = altGr[letter];
    out[`Key${letter.toUpperCase()}`] = {
      plain: letter,
      shift: letter.toUpperCase(),
      ...(mac
        ? { alt: optionChar(i, false), shiftAlt: optionChar(i, true) }
        : alt !== undefined
          ? { alt }
          : {}),
    };
  });
  return out;
}

/** AltGr with a letter on a Norwegian keyboard on Windows and Linux: € and µ. */
const NO_PC_ALTGR_LETTERS = { e: "€", m: "µ" };

/** Keys with a name, the same on every layout. */
const NAMED = [
  "Enter",
  "Escape",
  "Backspace",
  "Delete",
  "Tab",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "ContextMenu",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
];

function named(): { [code: string]: KeyChars } {
  const out: { [code: string]: KeyChars } = { Space: { plain: " ", shift: " " } };
  for (const name of NAMED) out[name] = { plain: name, shift: name };
  return out;
}

function table(
  rows: readonly (readonly [
    string,
    string,
    string,
    (string | undefined)?,
    (string | undefined)?,
  ])[],
): { [code: string]: KeyChars } {
  const out: { [code: string]: KeyChars } = {};
  for (const [code, plain, shift, alt, shiftAlt] of rows)
    out[code] = {
      plain,
      shift,
      ...(alt !== undefined ? { alt } : {}),
      ...(shiftAlt !== undefined ? { shiftAlt } : {}),
    };
  return out;
}

const US_PUNCTUATION: readonly (readonly [string, string, string])[] = [
  ["Digit1", "1", "!"],
  ["Digit2", "2", "@"],
  ["Digit3", "3", "#"],
  ["Digit4", "4", "$"],
  ["Digit5", "5", "%"],
  ["Digit6", "6", "^"],
  ["Digit7", "7", "&"],
  ["Digit8", "8", "*"],
  ["Digit9", "9", "("],
  ["Digit0", "0", ")"],
  ["Minus", "-", "_"],
  ["Equal", "=", "+"],
  ["BracketLeft", "[", "{"],
  ["BracketRight", "]", "}"],
  ["Backslash", "\\", "|"],
  ["Semicolon", ";", ":"],
  ["Quote", "'", '"'],
  ["Comma", ",", "<"],
  ["Period", ".", ">"],
  ["Slash", "/", "?"],
  ["Backquote", "`", "~"],
];

/** Option on a US Mac keyboard: characters that are not those of the key. */
const US_MAC_OPTION: { readonly [code: string]: readonly [string, string] } = {
  Digit1: ["¡", "⁄"],
  Digit2: ["™", "€"],
  Digit3: ["£", "‹"],
  Digit4: ["¢", "›"],
  Digit5: ["∞", "ﬁ"],
  Digit6: ["§", "ﬂ"],
  Digit7: ["¶", "‡"],
  Digit8: ["•", "°"],
  Digit9: ["ª", "·"],
  Digit0: ["º", "‚"],
  Minus: ["–", "—"],
  Equal: ["≠", "±"],
  BracketLeft: ["“", "”"],
  BracketRight: ["‘", "’"],
  Backslash: ["«", "»"],
  Semicolon: ["…", "Ú"],
  Quote: ["æ", "Æ"],
  Comma: ["≤", "¯"],
  Period: ["≥", "˘"],
  Slash: ["÷", "¿"],
  Backquote: ["Dead", "`"],
};

/** A Norwegian keyboard on Windows and Linux (AltGr gives the brackets). */
const NO_PC_ROWS: readonly (readonly [string, string, string, string?, string?])[] = [
  ["Backquote", "|", "§"],
  ["Digit1", "1", "!"],
  ["Digit2", "2", '"', "@"],
  ["Digit3", "3", "#", "£"],
  ["Digit4", "4", "¤", "$"],
  ["Digit5", "5", "%", "€"],
  ["Digit6", "6", "&"],
  ["Digit7", "7", "/", "{"],
  ["Digit8", "8", "(", "["],
  ["Digit9", "9", ")", "]"],
  ["Digit0", "0", "=", "}"],
  ["Minus", "+", "?"],
  ["Equal", "\\", "Dead", "Dead"],
  ["BracketLeft", "å", "Å"],
  ["BracketRight", "Dead", "Dead", "Dead"],
  ["Semicolon", "ø", "Ø"],
  ["Quote", "æ", "Æ"],
  ["Backslash", "'", "*"],
  ["Comma", ",", ";"],
  ["Period", ".", ":"],
  ["Slash", "-", "_"],
  ["IntlBackslash", "<", ">"],
];

/** A Norwegian keyboard on macOS (Option gives the brackets). */
const NO_MAC_ROWS: readonly (readonly [string, string, string, string?, string?])[] = [
  ["Backquote", "<", ">", "≤", "≥"],
  ["IntlBackslash", "'", "§"],
  ["Digit1", "1", "!", "©", "¡"],
  ["Digit2", "2", '"', "@", "®"],
  ["Digit3", "3", "#", "£", "¥"],
  ["Digit4", "4", "¤", "$", "¢"],
  ["Digit5", "5", "%", "∞", "‰"],
  ["Digit6", "6", "&", "§", "¶"],
  ["Digit7", "7", "/", "|", "\\"],
  ["Digit8", "8", "(", "[", "{"],
  ["Digit9", "9", ")", "]", "}"],
  ["Digit0", "0", "=", "≈", "≠"],
  ["Minus", "+", "?", "±", "¿"],
  ["Equal", "Dead", "Dead", "Dead", "Dead"],
  ["BracketLeft", "å", "Å", "˙", "˚"],
  ["BracketRight", "Dead", "Dead", "Dead", "Dead"],
  ["Semicolon", "ø", "Ø", "ö", "Ö"],
  ["Quote", "æ", "Æ", "ä", "Ä"],
  ["Backslash", "@", "*", "'", "•"],
  ["Comma", ",", ";", "‚", "„"],
  ["Period", ".", ":", "…", "·"],
  ["Slash", "-", "_", "–", "—"],
];

const PC = { mac: false };
const MAC = { mac: true };

/** The keyboards the check simulates. */
export const LAYOUTS: readonly Layout[] = [
  {
    name: "US, Windows and Linux",
    platform: PC,
    altGr: false,
    keys: { ...letters(false), ...table(US_PUNCTUATION), ...named() },
  },
  {
    name: "Norwegian, Windows and Linux",
    platform: PC,
    altGr: true,
    keys: { ...letters(false, NO_PC_ALTGR_LETTERS), ...table(NO_PC_ROWS), ...named() },
  },
  {
    name: "US, macOS",
    platform: MAC,
    altGr: false,
    keys: {
      ...letters(true),
      ...table(
        US_PUNCTUATION.map(([code, plain, shift]) => [
          code,
          plain,
          shift,
          US_MAC_OPTION[code]?.[0],
          US_MAC_OPTION[code]?.[1],
        ]),
      ),
      ...named(),
    },
  },
  {
    name: "Norwegian, macOS",
    platform: MAC,
    altGr: false,
    keys: { ...letters(true), ...table(NO_MAC_ROWS), ...named() },
  },
];

/** Every press the check tries on a layout: each key with each set of modifiers. */
export function* presses(layout: Layout): Generator<KeyInput> {
  const flags = [false, true];
  for (const [code, chars] of Object.entries(layout.keys)) {
    for (const shift of flags)
      for (const alt of flags) {
        // The character: Option on macOS and AltGr elsewhere change it; Alt
        // on Windows and Linux does not.
        const changes = alt && (layout.platform.mac || layout.altGr);
        const key = changes
          ? ((shift ? chars.shiftAlt : chars.alt) ?? (shift ? chars.shift : chars.plain))
          : shift
            ? chars.shift
            : chars.plain;
        for (const mod of flags)
          for (const other of flags) {
            if (layout.platform.mac) {
              // Cmd (Mod), Control (other), Option (alt).
              yield {
                key,
                code,
                metaKey: mod,
                ctrlKey: other,
                altKey: alt,
                shiftKey: shift,
                altGraph: false,
              };
            } else if (alt && layout.altGr) {
              // AltGr: Linux reports AltGraph (with Ctrl when it is held);
              // Windows reports Ctrl and Alt.
              yield {
                key,
                code,
                ctrlKey: mod,
                altKey: false,
                shiftKey: shift,
                metaKey: false,
                altGraph: true,
              };
              if (!mod && !other)
                yield {
                  key,
                  code,
                  ctrlKey: true,
                  altKey: true,
                  shiftKey: shift,
                  metaKey: false,
                  altGraph: true,
                };
            } else {
              // Ctrl (Mod), the Windows key (other), Alt.
              yield {
                key,
                code,
                ctrlKey: mod,
                altKey: alt,
                shiftKey: shift,
                metaKey: other,
                altGraph: false,
              };
            }
          }
      }
  }
}

function describePress(input: KeyInput, mac: boolean): string {
  const parts: string[] = [];
  if (mac) {
    if (input.metaKey) parts.push("Cmd");
    if (input.ctrlKey) parts.push("Control");
    if (input.altKey) parts.push("Option");
  } else {
    if (input.altGraph) parts.push("AltGr");
    if (input.ctrlKey && !(input.altGraph && input.altKey)) parts.push("Ctrl");
    if (input.altKey && !input.altGraph) parts.push("Alt");
    if (input.metaKey) parts.push("Win");
  }
  if (input.shiftKey) parts.push("Shift");
  parts.push(`${input.key === " " ? "Space" : input.key} (${input.code})`);
  return parts.join("+");
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

const PLATFORMS = [
  ["pc", PC],
  ["mac", MAC],
] as const;

function onPlatform(key: BrowserKey, platform: "pc" | "mac"): boolean {
  return key.on === "both" || key.on === platform;
}

/** Whether a shortcut is Alt with a letter or a digit, without Ctrl or Mod (Windows and Linux). */
function isAltKey(shortcut: Shortcut): boolean {
  const parts = shortcut.split("+");
  const key = parts.pop() ?? "";
  return (
    parts.includes("Alt") &&
    !parts.includes("Mod") &&
    !parts.includes("Ctrl") &&
    /^[\p{L}\p{N}]$/u.test(key)
  );
}

/** Every problem with these default shortcuts; none when they are fine. */
export function checkShortcuts(bindings: readonly KeyBinding[]): ShortcutProblem[] {
  const problems: ShortcutProblem[] = [];
  const valid: KeyBinding[] = [];
  for (const binding of bindings) {
    const normal = normalizeShortcut(binding.shortcut);
    if (normal === undefined)
      problems.push({
        kind: "invalid",
        shortcut: binding.shortcut,
        target: binding.target,
      });
    else valid.push({ ...binding, shortcut: normal });
  }

  // What the browsers do with the keys.
  for (const [name, platform] of PLATFORMS) {
    const browser = new Map<Shortcut, BrowserKey>();
    for (const key of BROWSER_KEYS) {
      const s = platformShortcut(key.shortcut, platform);
      if (s !== undefined && onPlatform(key, name)) browser.set(s, key);
    }
    const allowed = new Set(OVERRIDES.map((o) => platformShortcut(o.shortcut, platform)));
    const seen = new Set<string>();
    for (const binding of valid) {
      const s = platformShortcut(binding.shortcut, platform)!;
      const taken = browser.get(s);
      const key = `${s} ${binding.target}`;
      if (taken !== undefined && (taken.reserved || !allowed.has(s)) && !seen.has(key)) {
        seen.add(key);
        problems.push({
          kind: "browser",
          platform: name,
          shortcut: s,
          target: binding.target,
          what: taken.what,
          reserved: taken.reserved,
        });
      }
    }
  }
  for (const binding of valid)
    if (isAltKey(platformShortcut(binding.shortcut, PC)!))
      problems.push({ kind: "alt", shortcut: binding.shortcut, target: binding.target });

  // A tool's own keys: only what it takes on purpose from the keyboard map.
  const toolKeys = valid.filter((b) => b.shadows !== undefined);
  for (const key of toolKeys)
    for (const [name, platform] of PLATFORMS) {
      const s = platformShortcut(key.shortcut, platform)!;
      const seen = new Set<string>();
      for (const other of valid) {
        if (other.shadows !== undefined || other.own === true) continue;
        if (other.context !== key.context || other.target === key.target) continue;
        if (platformShortcut(other.shortcut, platform) !== s) continue;
        if (key.shadows!.includes(other.target) || seen.has(other.target)) continue;
        seen.add(other.target);
        problems.push({
          kind: "duplicate",
          context: key.context,
          platform: name,
          shortcut: s,
          targets: [key.target, other.target],
        });
      }
    }

  const mapped = valid.filter((b) => b.own !== true && b.shadows === undefined);
  const contexts = [...new Set(mapped.map((b) => b.context))];
  for (const context of contexts) {
    const own = mapped.filter((b) => b.context === context);
    // The same shortcut for two targets, on a platform.
    const maps = new Map<"pc" | "mac", Map<Shortcut, string>>();
    for (const [name, platform] of PLATFORMS) {
      const map = new Map<Shortcut, string>();
      for (const binding of own) {
        const s = platformShortcut(binding.shortcut, platform)!;
        const kept = map.get(s);
        if (kept === undefined) map.set(s, binding.target);
        else if (kept !== binding.target)
          problems.push({
            kind: "duplicate",
            context,
            platform: name,
            shortcut: s,
            targets: [kept, binding.target],
          });
      }
      maps.set(name, map);
    }
    // Presses on each keyboard.
    for (const layout of LAYOUTS) {
      const map = maps.get(layout.platform.mac ? "mac" : "pc")!;
      const reached = new Set<string>();
      const ambiguous = new Set<string>();
      for (const input of presses(layout)) {
        const candidates = shortcutCandidates(input, layout.platform);
        const targets: string[] = [];
        for (const c of candidates) {
          const target = map.get(c);
          if (target !== undefined && !targets.includes(target)) targets.push(target);
        }
        if (targets.length > 0) reached.add(targets[0]!);
        if (targets.length > 1) {
          const press = describePress(input, layout.platform.mac);
          const key = `${press} ${targets.join(" ")}`;
          if (ambiguous.has(key)) continue;
          ambiguous.add(key);
          problems.push({
            kind: "ambiguous",
            context,
            layout: layout.name,
            press,
            targets,
          });
        }
      }
      for (const target of new Set(own.map((b) => b.target)))
        if (!reached.has(target))
          problems.push({ kind: "unreachable", context, layout: layout.name, target });
    }
  }
  return problems;
}

/** A problem as a line of text, for a test's failure message. */
export function problemText(problem: ShortcutProblem): string {
  switch (problem.kind) {
    case "invalid":
      return `${problem.target}: "${problem.shortcut}" is not a shortcut`;
    case "duplicate":
      return `${problem.context}, ${problem.platform}: ${problem.shortcut} is both ${problem.targets[0]} and ${problem.targets[1]}`;
    case "ambiguous":
      return `${problem.context}, ${problem.layout}: ${problem.press} could be ${problem.targets.join(" or ")}`;
    case "unreachable":
      return `${problem.context}, ${problem.layout}: no key press reaches ${problem.target}`;
    case "browser":
      return `${problem.target}: ${problem.shortcut} on ${problem.platform} is the browser's (${problem.what})${problem.reserved ? ", and the browser keeps it" : ""}`;
    case "alt":
      return `${problem.target}: ${problem.shortcut} opens a menu of Firefox on Windows and Linux (E10)`;
  }
}

// ---------------------------------------------------------------------------
// The program's keys
// ---------------------------------------------------------------------------

/**
 * The editor's own keys on the canvas, read before the keyboard map: Enter
 * edits the selected text, Space held moves the canvas, Shift+F10 and the
 * menu key open the context menu, and Mod+X cuts (the browser's cut event).
 */
export const EDITOR_KEYS: readonly {
  readonly shortcut: string;
  readonly target: string;
}[] = [
  { shortcut: "Enter", target: "editor:edit-text" },
  { shortcut: "Space", target: "editor:hand" },
  { shortcut: "Shift+F10", target: "editor:menu" },
  { shortcut: "ContextMenu", target: "editor:menu" },
  { shortcut: "Mod+x", target: "editor:cut" },
];

/**
 * Keys a text being edited reads itself, besides the commands that run
 * while it is edited (`allowedWhileEditing`): Escape ends the editing,
 * Shift+F10 and the menu key open the element's menu, and the browser's own
 * editing of the text takes Enter, select all and the clipboard keys.
 */
export const TEXT_KEYS: readonly {
  readonly shortcut: string;
  readonly target: string;
}[] = [
  { shortcut: "Escape", target: "text:end" },
  { shortcut: "Shift+F10", target: "text:menu" },
  { shortcut: "ContextMenu", target: "text:menu" },
  { shortcut: "Enter", target: "text:new-line" },
  { shortcut: "Mod+a", target: "text:select-all" },
  { shortcut: "Mod+c", target: "text:copy" },
  { shortcut: "Mod+x", target: "text:cut" },
  { shortcut: "Mod+v", target: "text:paste" },
];

const ARROWS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"] as const;
const PANS = [
  "editor.navigation/pan-left",
  "editor.navigation/pan-right",
  "editor.navigation/pan-up",
  "editor.navigation/pan-down",
];

/**
 * The tools' own keys, which a tool reads before the keyboard map
 * (`ToolHandler.keyDown`), as the tools' code has them, with the targets of
 * the keyboard map each one takes on purpose and when. A tool id ending in
 * "/*" stands for every tool of that extension. Kept by hand: a change of a
 * tool's keys belongs here too.
 */
export const TOOL_KEYS: readonly {
  readonly tool: string;
  readonly shortcut: string;
  readonly when: string;
  readonly shadows?: readonly string[];
}[] = [
  {
    tool: "galatsa.select/select",
    shortcut: "Escape",
    when: "cancels a drag, hides the padlock, clears the selection",
  },
  {
    tool: "galatsa.select/select",
    shortcut: "Enter",
    when: "while the padlock is shown: unlocks",
    shadows: ["editor:edit-text"],
  },
  ...ARROWS.flatMap((arrow, i) => [
    {
      tool: "galatsa.select/select",
      shortcut: arrow,
      when: "while something is selected: nudges it",
      shadows: [PANS[i]!],
    },
    {
      tool: "galatsa.select/select",
      shortcut: `Shift+${arrow}`,
      when: "while something is selected: nudges it ten times as far",
    },
  ]),
  { tool: "galatsa.select/frame", shortcut: "Escape", when: "cancels a drag, or ends" },
  { tool: "galatsa.shape/*", shortcut: "Escape", when: "while drawing: cancels" },
  {
    tool: "galatsa.shape/pen",
    shortcut: "Enter",
    when: "while drawing: finishes the shape, open",
    shadows: ["editor:edit-text"],
  },
  {
    tool: "galatsa.shape/pen",
    shortcut: "Backspace",
    when: "while drawing: takes the last point back",
    shadows: ["galatsa.basics/delete"],
  },
  {
    tool: "galatsa.shape/points",
    shortcut: "Enter",
    when: "ends editing the points",
    shadows: ["editor:edit-text"],
  },
  ...["Delete", "Backspace"].map((shortcut) => ({
    tool: "galatsa.shape/points",
    shortcut,
    when: "removes the picked points (the shape, with its last ones)",
    shadows: ["galatsa.basics/delete"],
  })),
  {
    tool: "galatsa.shape/points",
    shortcut: "Mod+a",
    when: "picks every point of the shape",
    shadows: ["galatsa.basics/select-all"],
  },
  { tool: "galatsa.image/crop-tool", shortcut: "Escape", when: "cancels, or ends" },
  {
    tool: "galatsa.image/crop-tool",
    shortcut: "Enter",
    when: "ends cropping",
    shadows: ["editor:edit-text"],
  },
  { tool: "galatsa.routes/edit-path", shortcut: "Escape", when: "cancels, or ends" },
  {
    tool: "galatsa.routes/edit-path",
    shortcut: "Mod+a",
    when: "does nothing: select all would select what is not shown",
    shadows: ["galatsa.basics/select-all"],
  },
  ...["Delete", "Backspace"].map((shortcut) => ({
    tool: "galatsa.routes/edit-path",
    shortcut,
    when: "deletes the free area under the pointer",
    shadows: ["galatsa.basics/delete"],
  })),
];

/** Whether a tool id is one a `TOOL_KEYS` entry is for. */
export function toolKeyFor(entry: { readonly tool: string }, tool: string): boolean {
  return entry.tool.endsWith("/*")
    ? tool.startsWith(entry.tool.slice(0, -1))
    : entry.tool === tool;
}

interface Contribution {
  readonly id: string;
  readonly definition: {
    readonly shortcuts?: readonly string[];
    /** Only a command's (docs/adr/0057). */
    readonly textShortcuts?: readonly string[];
  };
}

/**
 * What the check needs of an editor host: its commands and tools per mode,
 * and the extensions whose element types are edited as text.
 */
export interface KeySource {
  readonly commands: { list(mode: Mode): readonly Contribution[] };
  tools(mode: Mode): readonly Contribution[];
  elementViews(): readonly { readonly id: string; readonly extension: string }[];
  elementType(
    type: string,
  ): { readonly editing?: { readonly textEditing?: unknown } | undefined } | undefined;
}

/**
 * Every default key of the program: per mode, the commands', the tools' and
 * the editor's own on the canvas, the tools' own keys, and what a text being
 * edited reads (for each extension whose texts are edited in place); and the
 * presentation's.
 */
export function programBindings(
  host: KeySource,
  playerKeys: readonly string[] = PLAYER_KEYS,
): KeyBinding[] {
  const out: KeyBinding[] = [];
  for (const mode of ["quick", "advanced"] as const) {
    const context = `canvas (${mode})`;
    for (const command of host.commands.list(mode))
      for (const shortcut of command.definition.shortcuts ?? [])
        out.push({ shortcut, target: command.id, context });
    for (const tool of host.tools(mode))
      for (const shortcut of tool.definition.shortcuts ?? [])
        out.push({ shortcut, target: tool.id, context });
    for (const key of EDITOR_KEYS) out.push({ ...key, context });
    const tools = host.tools(mode);
    for (const entry of TOOL_KEYS)
      for (const tool of tools)
        if (toolKeyFor(entry, tool.id))
          out.push({
            shortcut: entry.shortcut,
            target: `${tool.id} (${entry.shortcut})`,
            context,
            shadows: entry.shadows ?? [],
          });
    const textExtensions = new Set(
      host
        .elementViews()
        .filter((view) => host.elementType(view.id)?.editing?.textEditing !== undefined)
        .map((view) => view.extension),
    );
    for (const extension of textExtensions) {
      const text = `text of ${extension} (${mode})`;
      // The extension's own keys for its texts come before every other
      // binding of the key there (docs/adr/0057): Ctrl+K makes a link.
      const own = new Set<string>();
      for (const command of host.commands.list(mode))
        if (command.id.startsWith(`${extension}/`))
          for (const shortcut of command.definition.textShortcuts ?? []) {
            own.add(normalizeShortcut(shortcut) ?? shortcut);
            out.push({ shortcut, target: command.id, context: text });
          }
      for (const command of host.commands.list(mode))
        if (allowedWhileEditing(command.id, extension))
          for (const shortcut of command.definition.shortcuts ?? [])
            if (!own.has(normalizeShortcut(shortcut) ?? shortcut))
              out.push({ shortcut, target: command.id, context: text });
      for (const key of TEXT_KEYS) out.push({ ...key, context: text });
    }
  }
  for (const key of playerKeys) {
    // "+" alone is not a shortcut's spelling; no browser key is a bare +.
    if (key === "+") continue;
    out.push({
      shortcut: key === " " ? "Space" : key,
      target: `player:${key}`,
      context: "presentation",
      own: true,
    });
  }
  return out;
}
