// SPDX-License-Identifier: GPL-3.0-or-later

// What floats over the canvas: the toolbars of the selection and of text, the zoom
// controls, a tool's panel. While the canvas is zoomed they come under the pointer,
// and the wheel goes on doing what it does over the canvas; else Ctrl with it would
// zoom the whole page in a browser. Attached to the element: `{@attach overCanvas}`.

/** Whether something between `from` and `root` can be scrolled up or down: a long list. */
function scrolls(from: EventTarget | null, root: HTMLElement): boolean {
  for (
    let at = from instanceof Element ? from : null;
    at !== null;
    at = at.parentElement
  ) {
    if (
      at.scrollHeight > at.clientHeight &&
      /auto|scroll/.test(getComputedStyle(at).overflowY)
    )
      return true;
    if (at === root) break;
  }
  return false;
}

/** Passes the wheel over `node` to the canvas, whose handler reads where the pointer is. */
export function overCanvas(node: HTMLElement): () => void {
  const wheel = (event: WheelEvent): void => {
    if (!event.ctrlKey && !event.metaKey && scrolls(event.target, node)) return;
    event.preventDefault();
    const canvas = node.ownerDocument.querySelector(".galatsa-canvas");
    canvas?.dispatchEvent(new WheelEvent("wheel", event));
  };
  node.addEventListener("wheel", wheel, { passive: false });
  return () => node.removeEventListener("wheel", wheel);
}
