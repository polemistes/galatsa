// SPDX-License-Identifier: GPL-3.0-or-later

// For tests: the browser's caches in memory, and a site on a network that can go.

/** Caches in memory, kept in the order they were made, as CacheStorage keeps them. */
export class MemoryCaches {
  readonly stores = new Map<string, Map<string, Response>>();

  readonly fetch: (request: Request) => Promise<Response>;

  constructor(fetch: (request: Request) => Promise<Response>) {
    this.fetch = fetch;
  }

  async open(name: string): Promise<Cache> {
    let store = this.stores.get(name);
    if (store === undefined) {
      store = new Map();
      this.stores.set(name, store);
    }
    const entries = store;
    const fetch = this.fetch;
    const key = (request: RequestInfo | URL) =>
      typeof request === "string"
        ? request
        : request instanceof URL
          ? request.href
          : request.url;
    return {
      async match(request: RequestInfo | URL) {
        return entries.get(key(request))?.clone();
      },
      async put(request: RequestInfo | URL, response: Response) {
        entries.set(key(request), response);
      },
      async delete(request: RequestInfo | URL) {
        return entries.delete(key(request));
      },
      async keys() {
        return [...entries.keys()].map((url) => new Request(url));
      },
      async addAll(requests: Request[]) {
        // All or nothing, as the browser's addAll.
        const responses = await Promise.all(requests.map((r) => fetch(r)));
        if (responses.some((r) => !r.ok)) throw new TypeError("A file was not found");
        requests.forEach((r, i) => entries.set(r.url, responses[i]!));
      },
    } as unknown as Cache;
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }

  async has(name: string): Promise<boolean> {
    return this.stores.has(name);
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    for (const name of this.stores.keys()) {
      const hit = await (await this.open(name)).match(request);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
}

/** A site on the network: its files, and whether it can be reached. */
export class Network {
  files = new Map<string, string>();
  online = true;
  readonly requests: Request[] = [];

  fetch = async (request: Request): Promise<Response> => {
    this.requests.push(request);
    if (!this.online) throw new TypeError("Failed to fetch");
    const body = this.files.get(request.url);
    return body === undefined
      ? new Response("not found", { status: 404 })
      : new Response(body, { status: 200 });
  };
}
