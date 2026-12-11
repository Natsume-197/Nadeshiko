import type { Driver } from 'unstorage';

export interface BoundedMemoryOptions {
  /** Maximum number of cached items kept in memory per worker. */
  maxEntries: number;
  /** Approximate UTF-8 byte ceiling across all cached keys and values per worker. */
  maxBytes: number;
}

export const DEFAULT_NITRO_CACHE_MAX_ENTRIES = 2_000;
export const DEFAULT_NITRO_CACHE_MAX_BYTES = 64 * 1024 * 1024; // 64 MiB per worker

interface CacheSlot {
  value: unknown;
  bytes: number;
}

function estimateBytes(key: string, value: unknown): number {
  const keyBytes = Buffer.byteLength(key, 'utf8');
  if (typeof value === 'string') return keyBytes + Buffer.byteLength(value, 'utf8');
  if (Buffer.isBuffer(value)) return keyBytes + value.byteLength;
  if (value instanceof Uint8Array) return keyBytes + value.byteLength;
  try {
    return keyBytes + Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
  } catch {
    return keyBytes + 64;
  }
}

/**
 * Bounded LRU `unstorage` driver built on a native `Map` (no external `lru-cache` version mismatch).
 * Replaces Nitro's unbounded default `memory` cache driver so crawlers walking kanji/word/media routes
 * cannot grow per-worker heap memory without limit.
 */
export function createBoundedMemoryDriver(
  options: BoundedMemoryOptions = {
    maxEntries: DEFAULT_NITRO_CACHE_MAX_ENTRIES,
    maxBytes: DEFAULT_NITRO_CACHE_MAX_BYTES,
  },
): Driver {
  const { maxEntries, maxBytes } = options;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError(`maxEntries must be a positive integer, got ${maxEntries}`);
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError(`maxBytes must be a positive integer, got ${maxBytes}`);
  }

  const entries = new Map<string, CacheSlot>();
  let totalBytes = 0;

  const remove = (key: string): void => {
    const existing = entries.get(key);
    if (!existing) return;
    entries.delete(key);
    totalBytes -= existing.bytes;
  };

  const get = (key: string): unknown => {
    const existing = entries.get(key);
    if (!existing) return null;
    // Promote to most-recently-used in O(1).
    entries.delete(key);
    entries.set(key, existing);
    return existing.value;
  };

  const set = (key: string, value: unknown): void => {
    remove(key);
    const bytes = estimateBytes(key, value);
    // Refuse single items larger than the whole budget rather than wiping every other entry.
    if (bytes > maxBytes) return;

    entries.set(key, { value, bytes });
    totalBytes += bytes;

    while (entries.size > maxEntries || totalBytes > maxBytes) {
      const oldest = entries.keys().next();
      if (oldest.done) break;
      remove(oldest.value);
    }
  };

  return {
    name: 'bounded-memory',
    options,
    hasItem(key: string) {
      return entries.has(key);
    },
    getItem(key: string) {
      return get(key) as ReturnType<Driver['getItem']>;
    },
    getItemRaw(key: string) {
      return get(key);
    },
    setItem(key: string, value: string) {
      set(key, value);
    },
    setItemRaw(key: string, value: unknown) {
      set(key, value);
    },
    removeItem(key: string) {
      remove(key);
    },
    getKeys() {
      return [...entries.keys()];
    },
    clear() {
      entries.clear();
      totalBytes = 0;
    },
    dispose() {
      entries.clear();
      totalBytes = 0;
    },
  };
}
