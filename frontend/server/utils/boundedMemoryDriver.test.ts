import { createStorage } from 'unstorage';
import memoryDriver from 'unstorage/drivers/memory';
import { describe, expect, it } from 'vitest';
import { createBoundedMemoryDriver } from './boundedMemoryDriver';

describe('createBoundedMemoryDriver', () => {
  it('evicts the least-recently-used entry once maxEntries is exceeded', async () => {
    const storage = createStorage();
    storage.mount('cache', createBoundedMemoryDriver({ maxEntries: 2, maxBytes: 1024 }));

    await storage.setItem('cache:a', { v: 1 });
    await storage.setItem('cache:b', { v: 2 });
    // Reading `a` promotes it ahead of `b`.
    expect(await storage.getItem('cache:a')).toEqual({ v: 1 });

    await storage.setItem('cache:c', { v: 3 });

    expect(await storage.getItem('cache:b')).toBeNull();
    expect(await storage.getItem('cache:a')).toEqual({ v: 1 });
    expect(await storage.getItem('cache:c')).toEqual({ v: 3 });
  });

  it('evicts oldest entries to stay under maxBytes and skips items larger than the whole budget', async () => {
    const storage = createStorage();
    storage.mount('cache', createBoundedMemoryDriver({ maxEntries: 100, maxBytes: 60 }));

    await storage.setItem('cache:k1', '12345678901234567890');
    await storage.setItem('cache:k2', '12345678901234567890');
    // Third entry pushes total past 60 bytes and evicts k1.
    await storage.setItem('cache:k3', '12345678901234567890');

    expect(await storage.getItem('cache:k1')).toBeNull();
    expect(await storage.getItem('cache:k2')).toBe('12345678901234567890');
    expect(await storage.getItem('cache:k3')).toBe('12345678901234567890');

    // A single oversized entry is skipped without wiping existing entries.
    await storage.setItem('cache:huge', 'x'.repeat(200));
    expect(await storage.getItem('cache:huge')).toBeNull();
    expect(await storage.getItem('cache:k2')).toBe('12345678901234567890');
  });

  it('updates size accounting cleanly on overwrite, remove, and clear', async () => {
    const storage = createStorage();
    storage.mount('cache', createBoundedMemoryDriver({ maxEntries: 10, maxBytes: 60 }));

    await storage.setItem('cache:x', '12345678901234567890');
    await storage.setItem('cache:x', 'short');
    await storage.setItem('cache:y', '12345678901234567890');

    expect(await storage.getItem('cache:x')).toBe('short');
    expect(await storage.getItem('cache:y')).toBe('12345678901234567890');

    await storage.removeItem('cache:x');
    expect(await storage.hasItem('cache:x')).toBe(false);

    await storage.clear('cache');
    expect(await storage.getKeys('cache')).toEqual([]);
  });

  it('replaces an existing memory mount cleanly after awaiting unmount', async () => {
    const storage = createStorage();
    storage.mount('cache', memoryDriver());
    await storage.setItem('cache:old', 'before');

    await storage.unmount('cache');
    storage.mount('cache', createBoundedMemoryDriver({ maxEntries: 2, maxBytes: 1024 }));

    expect(await storage.getItem('cache:old')).toBeNull();
    await storage.setItem('cache:a', 'first');
    await storage.setItem('cache:b', 'second');
    await storage.setItem('cache:c', 'third');
    expect(await storage.getItem('cache:a')).toBeNull();
    expect(await storage.getItem('cache:c')).toBe('third');
  });

  it('rejects non-positive bounds', () => {
    expect(() => createBoundedMemoryDriver({ maxEntries: 0, maxBytes: 100 })).toThrow(RangeError);
    expect(() => createBoundedMemoryDriver({ maxEntries: 10, maxBytes: 0 })).toThrow(RangeError);
  });
});
