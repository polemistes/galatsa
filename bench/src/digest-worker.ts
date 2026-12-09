// SPDX-License-Identifier: GPL-3.0-or-later

// The id and CRC-32 of a Blob computed in a worker, for the storage check
// page's measurement of how fast that is off the page's thread.
import { digestBlob } from "@galatsa/storage";

self.onmessage = async (event: MessageEvent<{ blob: Blob; chunk: number }>) => {
  const started = performance.now();
  const digest = await digestBlob(event.data.blob, event.data.chunk);
  self.postMessage({ id: digest.id, ms: performance.now() - started });
};
