import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import {
  buildSmartSearchHash,
  checkSmartSearchQuota,
  consumeSmartSearchQuota,
  isComprehensionLevelAllowed,
  resolveSmartSearchAccess,
} from '@app/services/vocabulary/quota';

describe('smart search quota & gating', () => {
  it('allows the i+N filter for Seed and admin, and denies a free reader', () => {
    const free = resolveSmartSearchAccess({ role: 'USER' }, []);
    expect(free).toEqual({ unlimited: false });
    expect(isComprehensionLevelAllowed(free, 0)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 1)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 2)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 3)).toBe(false);

    const seed = resolveSmartSearchAccess({ role: 'PATREON' }, ['smart-search']);
    expect(seed).toEqual({ unlimited: true });
    expect(isComprehensionLevelAllowed(seed, 0)).toBe(true);
    expect(isComprehensionLevelAllowed(seed, 3)).toBe(true);

    const admin = resolveSmartSearchAccess({ role: 'ADMIN' }, []);
    expect(admin).toEqual({ unlimited: true });
    expect(isComprehensionLevelAllowed(admin, 0)).toBe(true);
    expect(isComprehensionLevelAllowed(admin, 3)).toBe(true);
  });

  it('produces deterministic search hashes that change when query, level, mode or revision changes', () => {
    const base = {
      userId: 42,
      query: '食べる',
      level: 1 as const,
      mode: 'exact' as const,
      filtersKey: 'cat=ANIME',
      vocabularyRevision: 3,
    };
    const h1 = buildSmartSearchHash(base);
    const h2 = buildSmartSearchHash({ ...base });
    const hRev = buildSmartSearchHash({ ...base, vocabularyRevision: 4 });
    const hMode = buildSmartSearchHash({ ...base, mode: 'at_most' });

    expect(h1).toBe(h2);
    expect(h1).not.toBe(hRev);
    expect(h1).not.toBe(hMode);
  });

  it('checks and consumes the daily quota', async () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 10, has_hash: false }])
      .mockResolvedValueOnce([{ count: 1, has_hash: true }]);
    const ds = { query } as unknown as DataSource;

    const fresh = await checkSmartSearchQuota(ds, 7, 'h1', 10, now);
    expect(fresh.allowed).toBe(true);
    expect(fresh.remaining).toBe(10);
    expect(fresh.resetAtUtc).toBe('2026-12-02T00:00:00.000Z');

    const exhausted = await checkSmartSearchQuota(ds, 7, 'h2', 10, now);
    expect(exhausted.allowed).toBe(false);
    expect(exhausted.remaining).toBe(0);

    const consumed = await consumeSmartSearchQuota(ds, 7, 'h1', 10, now);
    expect(consumed.allowed).toBe(true);
    expect(consumed.used).toBe(1);
    expect(consumed.remaining).toBe(9);
  });
});
