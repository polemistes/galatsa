// SPDX-License-Identifier: GPL-3.0-or-later

// Data the program fetches when it needs it, and that the user can have all of
// on the machine, to work without a network
// (docs/adr/0081-map-data-in-the-editions.md): the fine map data of the web
// edition. The program gives it to the editor (`EditorAppOptions.mapData`),
// which shows it in the settings.

/**
 * Data the user has asked the program to fetch from a service of others, and that is kept
 * for the next time (docs/adr/0088-finer-heights.md). The settings show how much there is
 * (`EditorAppOptions.fetchedData`).
 */
export interface FetchedData {
  /** What the service it is from is called. */
  readonly name: string;
  /** How many bytes there are. */
  size(): Promise<number>;
  /** Takes it away. Nothing in any presentation is changed. */
  remove(): Promise<void>;
}

export interface KeptDataState {
  /** How many bytes there are in all, and how many of them are here. */
  readonly all: number;
  readonly here: number;
  /** The rest is being fetched. */
  readonly isFetching: boolean;
  /** Why not all of it came: no network, or no room in the browser. */
  readonly problem: "network" | "room" | null;
}

export interface KeptData {
  /** Null until it is known (`look`). */
  readonly state: KeptDataState | null;
  subscribe(listener: () => void): () => void;
  /** Finds out how much is here. */
  look(): void;
  /** Fetches the rest, and from now on what new versions add. */
  keepAll(): void;
  /** Stops fetching. What has come stays. */
  stop(): void;
  /** Takes away all that is here; it is fetched again when it is needed. */
  remove(): void;
}
