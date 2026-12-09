// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Whether this page's engine opens media from an address (the app plays
// from the disk through a server on 127.0.0.1, docs/adr/0068). Until one
// has opened, a file that does not open from its address is tried once more
// from a Blob, in case the engine refuses the address itself; once one has,
// a file that does not open is one this machine does not play, and no Blob
// is made of it.

let opened = false;

/** A file opened from an address: the engine takes them. */
export function addressOpened(): void {
  opened = true;
}

/** True once a file has opened from an address in this page. */
export function addressesOpen(): boolean {
  return opened;
}
