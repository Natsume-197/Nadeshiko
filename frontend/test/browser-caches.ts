import { vi } from 'vitest';

/** The browser's Cache Storage in memory, which the test page does not have. */
class MemoryCache {
  readonly entries = new Map<string, Response>();
  /** What it refuses to keep, as a full disk does. */
  full = false;

  private urlOf = (request: RequestInfo | URL) =>
    new URL(typeof request === 'string' ? request : 'url' in request ? request.url : request.href, 'http://localhost')
      .href;
  match = async (request: RequestInfo | URL) => this.entries.get(this.urlOf(request))?.clone();
  matchAll = async () => [...this.entries.values()].map((response) => response.clone());
  keys = async () => [...this.entries.keys()].map((url) => ({ url }) as Request);
  delete = async (request: RequestInfo | URL) => this.entries.delete(this.urlOf(request));
  addAll = async (requests: string[]) => {
    await Promise.all(requests.map(async (url) => this.put(url, await fetch(url))));
  };
  put = async (request: RequestInfo | URL, response: Response) => {
    if (this.full) throw new DOMException('No room', 'QuotaExceededError');
    this.entries.set(this.urlOf(request), response);
  };
}

export function stubCaches() {
  const stores = new Map<string, MemoryCache>();
  const open = async (name: string) => {
    const store = stores.get(name) ?? new MemoryCache();
    stores.set(name, store);
    return store;
  };
  vi.stubGlobal('caches', {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (request: RequestInfo | URL) => {
      for (const store of stores.values()) {
        const kept = await store.match(request);
        if (kept) return kept;
      }
    },
  });
  return stores;
}
