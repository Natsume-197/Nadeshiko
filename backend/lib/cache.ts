import { getMeter } from '@config/telemetry';

type CacheNamespace = symbol;

/** Fallback cap for namespaces created without an explicit limit. */
const DEFAULT_MAX_ENTRIES = 10_000;

interface NamespaceInfo {
  name: string;
  maxEntries: number;
}

const namespaces = new Map<CacheNamespace, NamespaceInfo>();

export function createCacheNamespace(name: string, maxEntries: number = DEFAULT_MAX_ENTRIES): CacheNamespace {
  const namespace = Symbol(name);
  namespaces.set(namespace, { name, maxEntries });
  return namespace;
}

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

class AppCache {
  private store = new Map<CacheNamespace, Map<string, CacheEntry>>();
  /** What `getOrCompute` is working out now. */
  private computing = new Map<CacheNamespace, Map<string, Promise<unknown>>>();

  get<T>(namespace: CacheNamespace, key: string): T | null {
    const nsStore = this.store.get(namespace);
    if (!nsStore) {
      return null;
    }

    const entry = nsStore.get(key);
    if (!entry) {
      return null;
    }

    if (entry.expiresAt <= Date.now()) {
      nsStore.delete(key);
      if (nsStore.size === 0) {
        this.store.delete(namespace);
      }
      return null;
    }

    // Map iterates in insertion order, so re-inserting marks this key as most
    // recently used and keeps the eviction pass in `set` LRU rather than FIFO.
    nsStore.delete(key);
    nsStore.set(key, entry);

    return entry.value as T;
  }

  /**
   * Works out a value once, whoever asks for it meanwhile: many readers at a server that has just started would each work
   * out the same. One whose key is deleted meanwhile is from before that, so it is not kept.
   */
  async getOrCompute<T>(namespace: CacheNamespace, key: string, ttlMs: number, compute: () => Promise<T>): Promise<T> {
    const cached = this.get<T>(namespace, key);
    if (cached !== null) return cached;
    const running = this.computing.get(namespace) ?? new Map<string, Promise<unknown>>();
    this.computing.set(namespace, running);
    const started = running.get(key);
    if (started) return started as Promise<T>;

    const isCurrent = () => this.computing.get(namespace)?.get(key) === computed;
    const computed: Promise<T> = compute().then(
      (value) => {
        if (isCurrent()) {
          running.delete(key);
          this.set(namespace, key, value, ttlMs);
        }
        return value;
      },
      (error) => {
        if (isCurrent()) running.delete(key);
        throw error;
      },
    );
    running.set(key, computed);
    return computed;
  }

  set<T>(namespace: CacheNamespace, key: string, value: T, ttlMs: number): void {
    const expiresAt = Date.now() + ttlMs;
    let targetStore = this.store.get(namespace);
    if (!targetStore) {
      targetStore = new Map();
      this.store.set(namespace, targetStore);
    }

    targetStore.delete(key);
    targetStore.set(key, { expiresAt, value });
    this.evict(namespace, targetStore);
  }

  delete(namespace: CacheNamespace, key: string): void {
    this.computing.get(namespace)?.delete(key);
    const nsStore = this.store.get(namespace);
    if (!nsStore) {
      return;
    }

    nsStore.delete(key);
    if (nsStore.size === 0) {
      this.store.delete(namespace);
    }
  }

  deleteWhere<T>(namespace: CacheNamespace, predicate: (key: string, value: T) => boolean): void {
    // Their values are not known yet, so any of them could be one of those.
    this.computing.delete(namespace);
    const nsStore = this.store.get(namespace);
    if (!nsStore) {
      return;
    }

    for (const [key, entry] of nsStore) {
      if (entry.expiresAt <= Date.now()) {
        nsStore.delete(key);
        continue;
      }

      if (predicate(key, entry.value as T)) {
        nsStore.delete(key);
      }
    }

    if (nsStore.size === 0) {
      this.store.delete(namespace);
    }
  }

  invalidate(namespace: CacheNamespace): void {
    this.computing.delete(namespace);
    this.store.delete(namespace);
  }

  /** Count all entries still held, including expired-but-unswept entries, because they occupy the Map and heap;
   * scanning for TTL validity on every scrape would distort the metric. */
  size(namespace: CacheNamespace): number {
    return this.store.get(namespace)?.size ?? 0;
  }

  /**
   * Keeps a namespace within its entry cap. Expired entries are dropped first so
   * a burst of unique keys does not evict live entries while dead ones linger.
   */
  private evict(namespace: CacheNamespace, nsStore: Map<string, CacheEntry>): void {
    const maxEntries = namespaces.get(namespace)?.maxEntries ?? DEFAULT_MAX_ENTRIES;
    if (nsStore.size <= maxEntries) {
      return;
    }

    const now = Date.now();
    for (const [key, entry] of nsStore) {
      if (nsStore.size <= maxEntries) break;
      if (entry.expiresAt <= now) {
        nsStore.delete(key);
      }
    }

    for (const key of nsStore.keys()) {
      if (nsStore.size <= maxEntries) break;
      nsStore.delete(key);
    }
  }
}

export const Cache = new AppCache();

/** Expose per-namespace entry counts and caps for diagnosing heap pressure, not as an alert: an LRU at its cap is
 * healthy. Count entries rather than bytes to avoid walking values on every scrape, and emit zeroes for empty
 * namespaces. */
export function registerCacheMetrics(): void {
  const meter = getMeter();

  const entries = meter.createObservableGauge('cache.entries', {
    description: 'Live entries held by each in-process cache namespace',
    unit: '{entry}',
  });
  const capacity = meter.createObservableGauge('cache.max_entries', {
    description: 'Entry cap configured for each in-process cache namespace',
    unit: '{entry}',
  });

  meter.addBatchObservableCallback(
    (result) => {
      for (const [namespace, info] of namespaces) {
        const attributes = { 'cache.namespace': info.name };
        result.observe(entries, Cache.size(namespace), attributes);
        result.observe(capacity, info.maxEntries, attributes);
      }
    },
    [entries, capacity],
  );
}
