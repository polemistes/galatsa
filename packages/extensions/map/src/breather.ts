// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

/** How long long work goes on before it gives way, in milliseconds. */
const SLICE_MS = 8;

/**
 * Lets others have their turn during long work: the page draws and takes input,
 * a worker gets its messages. What it gives is called often, and gives a promise
 * to wait for when it is time to, else undefined.
 */
export function breather(): () => Promise<void> | undefined {
  let since = performance.now();
  return () => {
    if (performance.now() - since < SLICE_MS) return undefined;
    // A message to oneself, not a timer: browsers hold a hidden page's timers
    // back, and an export goes on in one.
    return new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        since = performance.now();
        resolve();
      };
      port2.postMessage(null);
    });
  };
}
