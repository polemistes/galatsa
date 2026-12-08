// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

/**
 * Puts a video element into the page, unseen: one pixel in the corner, see-
 * through, out of the way of the pointer and of screen readers. WebKitGTK
 * (the Linux app's engine) draws a video's pictures into a canvas only from
 * an element laid out on the screen; from one outside the page, hidden with
 * display: none or placed off the screen, every point comes out see-through
 * (docs/adr/0064, "Measurements"). Sounds need no place. Called before the
 * element gets its source.
 */
export function placeUnseen(el: HTMLMediaElement, doc: Document): void {
  if (!(el instanceof HTMLVideoElement)) return;
  // Its pictures are read back from a canvas (the still picture): asked for
  // as CORS, so that the page's own Blob URL counts as readable however an
  // engine classes it. WebKit on macOS taints the canvas a WebM is drawn
  // into all the same (docs/adr/0064, "Known limitations").
  el.crossOrigin = "anonymous";
  const s = el.style;
  s.position = "fixed";
  s.left = "0";
  s.top = "0";
  s.width = "1px";
  s.height = "1px";
  s.opacity = "0";
  s.pointerEvents = "none";
  el.setAttribute("aria-hidden", "true");
  (doc.body ?? doc.documentElement).append(el);
}
