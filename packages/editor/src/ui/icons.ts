// SPDX-License-Identifier: GPL-3.0-or-later

// The program's icon set (docs/adr/0016): line drawings on a 24 × 24 grid,
// drawn with a 2 px round stroke and no fill, made for Galatsa (no icon
// library). Tools and commands name an icon with `icon`; without one, the
// toolbar looks for their name here ("galatsa.shape/rect" → "rect"), and
// falls back to a dot.

/** Each icon is one SVG path, in a 24 × 24 view box. */
export const ICONS: { readonly [name: string]: string } = {
  select: "M5 3v16l4.5-4.5 3 6.5 2.5-1-3-6.5H18Z",
  // i18n-ignore: an SVG path, not text
  text: "M5 6V4h14v2M12 4v16M9 20h6",
  rect: "M4 6h16v12H4Z",
  ellipse: "M3 12a9 6.5 0 1 0 18 0a9 6.5 0 1 0-18 0Z",
  triangle: "M12 4l9 15H3Z",
  line: "M5 19L19 5",
  arrow: "M5 19L19 5M10 5h9v9",
  // A right-angle line with a head: across, down, across (docs/adr/0063).
  elbow: "M3 5h8v14h8M16 16l3 3-3 3",
  // A bow with a wide head, and a line with teeth on one side (docs/adr/0076).
  sweep: "M4 19C4 11 8 8 14 8M14 4l6 4-6 4Z",
  "front-line": "M3 17h18M5 17l3-6 3 6M13 17l3-6 3 6",
  "speech-bubble": "M4 5h16v10h-9l-5 4v-4H4Z",
  bracket: "M10 4H6v16h4",
  "block-arrow": "M3 9h10V5l8 7-8 7v-4H3Z",
  star: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7Z",
  polygon: "M7.5 4h9l4.5 8-4.5 8h-9L3 12Z",
  parallelogram: "M8 5h13l-5 14H3Z",
  cross: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z",
  cloud: "M7 18a4 4 0 0 1-.7-7.9A5.5 5.5 0 0 1 17 8.5a4.75 4.75 0 0 1 0 9.5Z",
  pen: "M5 19l2-7 7-7 5 5-7 7ZM5 19l5-5",
  // Drawing by hand (docs/adr/0062): a line drawn by hand, a marker over a
  // line, an eraser.
  freehand: "M3 15c2.5-5 4.5-5 6 0s3.5 5 6 0 3.5-5 6 0",
  highlighter: "M9 14l6-10 4 2.5-6 10ZM9 14l-1 3 3 1.5 2-2M4 21h16",
  eraser: "M8 20l-4-4 10-10 6 6-10 10ZM8 20h12M9 11l5 5",
  points: "M4 18C7 6 17 6 20 18M3 17h2v2H3ZM19 17h2v2h-2ZM11 7h2v2h-2ZM6 8h12",
  crop: "M6 2v16h16M2 6h16v16",
  table: "M3 5h18v14H3ZM3 10h18M3 15h18M9 5v14M15 5v14",
  chart: "M3 3v18h18M7 17v-5M12 17V7M17 17v-8",
  // A folded map, and a place in a frame: what the map shows (docs/adr/0074).
  map: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3ZM9 3v15M15 6v15",
  // A map with a drop of colour (docs/adr/0078).
  "map-colour":
    "M12 18l-3-1.500-6 3V4.500l6-3 6 3 6-3V10M9 1.500v15M15 4.500V9M18 12.500c2 2.300 3 3.800 3 5.200a3 3 0 0 1-6 0c0-1.400 1-2.900 3-5.200Z",
  // A pin (docs/adr/0082).
  "map-place":
    "M12 21.500s6.500-5.700 6.500-11.500a6.500 6.500 0 0 0-13 0c0 5.800 6.500 11.500 6.500 11.500ZM12 7.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Z",
  "map-view":
    "M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M12 17.5s4-4 4-7a4 4 0 0 0-8 0c0 3 4 7 4 7ZM12 10v.5",
  image:
    "M3 5h18v14H3ZM3 16l5-5 5 5M12 15l3-3 6 6M17 8.5a1.5 1.5 0 1 1-3 0a1.5 1.5 0 1 1 3 0",
  frame: "M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M8 8h8v8H8Z",
  route:
    "M3 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M17 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 18c7 0 3-12 10-12",
  undo: "M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-4",
  redo: "M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h4",
  present: "M3 4h18v12H3ZM12 16v4M8 20h8M10 7.5v5l4.5-2.5Z",
  open: "M3 6h6l2 2h10v11H3Z",
  // The start page, "My presentations" (docs/adr/0033-library.md).
  // Stacked cards: the reusables (docs/adr/0044).
  reusables: "M7 4h12v12H7ZM4 8v12h12",
  // A folder (the start page's folders, docs/adr/0044).
  folder: "M3 6h6l2 2h10v11H3Z",
  library: "M4 4h7v7H4ZM13 4h7v7h-7ZM4 13h7v7H4ZM13 13h7v7h-7Z",
  remove: "M6 6l12 12M18 6L6 18",
  save: "M12 3v12M7 10l5 5 5-5M4 17v4h16v-4",
  export: "M12 15V3M7 8l5-5 5 5M4 13v8h16v-8",
  // A clock with an arrow going back: the version history (docs/adr/0043).
  history: "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4M12 8v4l3 2",
  "save-as": "M10 3v10M5 8l5 5 5-5M4 17v4h16v-4M18 3v6M15 6h6",
  dot: "M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  // The settings and the zoom controls on the canvas.
  settings:
    "M19.1 9.3L21.8 9.8L21.8 14.2L19.1 14.7L18.9 15.1L20.4 17.4L17.4 20.4L15.1 18.9L14.7 19.1L14.2 21.8L9.8 21.8L9.3 19.1L8.9 18.9L6.6 20.4L3.6 17.4L5.1 15.1L4.9 14.7L2.2 14.2L2.2 9.8L4.9 9.3L5.1 8.9L3.6 6.6L6.6 3.6L8.9 5.1L9.3 4.9L9.8 2.2L14.2 2.2L14.7 4.9L15.1 5.1L17.4 3.6L20.4 6.6L18.9 8.9ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  "zoom-in": "M4 10a6 6 0 1 0 12 0a6 6 0 1 0-12 0M14.5 14.5L20 20M7 10h6M10 7v6",
  "zoom-out": "M4 10a6 6 0 1 0 12 0a6 6 0 1 0-12 0M14.5 14.5L20 20M7 10h6",
  "view-all": "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  // A list with a magnifying glass: the command search.
  help: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17v1",
  search: "M3 6h14M3 11h6M3 16h5M11 15a4 4 0 1 0 8 0a4 4 0 1 0-8 0M18 18l3 3",
  mouse: "M7 9a5 5 0 0 1 10 0v6a5 5 0 0 1-10 0ZM12 4v5",
  trackpad: "M3 5h18v14H3ZM3 15h18M12 15v4",
  // The side panels and the presentation menu.
  "fold-start": "M14 6l-6 6 6 6M19 4v16",
  "unfold-start": "M10 6l6 6-6 6M5 4v16",
  "menu-down": "M7 10l5 5 5-5",
  // The toolbar over the selection.
  // The toolbar over a text being edited (docs/adr/0052)
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7ZM7 12h7a3.5 3.5 0 0 1 0 7H7Z",
  italic: "M10 5h7M7 19h7M14 5l-4 14",
  underline: "M7 4v7a5 5 0 0 0 10 0V4M5 20h14",
  // Two links of a chain: a link (docs/adr/0057).
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  bullets: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  numbers:
    "M10 6h10M10 12h10M10 18h10M4 5l1.5-1v4.5M3.8 14.6a1.3 1.3 0 0 1 2.4.7c0 1-2.4 2-2.4 3.3h2.6",
  front: "M4 9h11v11H4ZM9 9V4h11v11h-5",
  back: "M9 4h11v11H9ZM9 9H4v11h11v-5",
  lock: "M6 11h12v10H6ZM8 11V7a4 4 0 0 1 8 0v4",
  unlock: "M6 11h12v10H6ZM8 11V7a4 4 0 0 1 7.5-2",
  delete: "M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6M14 10v6",
  "route-add": "M3 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 18c6 0 4-8 8-9M18 3v6M15 6h6",
  // Elements shown one at a time: three rows, the first with its number filled in.
  "one-at-a-time": "M3 4h4v4H3ZM4 6h2M11 6h10M3 12h4M11 12h10M3 18h4M11 18h10",
  // Editing the path on the canvas: numbered marks joined by a line, and a pencil.
  "route-edit":
    "M2 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M5.5 15.5L12.5 6.5M14 21l1-3 6-6 2 2-6 6Z",
  // Advanced mode: three sliders.
  advanced: "M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4",
  // More (the toolbar's buttons that do not fit): three dots.
  more: "M5 12h.01M12 12h.01M19 12h.01",
  // Insert: a plus in a box.
  insert: "M4 4h16v16H4ZM12 8v8M8 12h8",
  // The canvas's background: a sheet with diagonal strokes behind a smaller one.
  background: "M3 4h18v16H3ZM3 10l6-6M3 16l12-12M7 20l14-14M13 20l8-8M9 9h6v6H9Z",
};

const DOT = "M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0";

/**
 * The path of the icon for a contribution: its `icon`, else its name (the
 * part of its id after the slash), else a dot.
 */
export function iconPath(icon: string | undefined, id: string): string {
  const named = icon === undefined ? undefined : ICONS[icon];
  if (named !== undefined) return named;
  return ICONS[id.slice(id.indexOf("/") + 1)] ?? DOT;
}
