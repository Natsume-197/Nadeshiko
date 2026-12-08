import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { PatreonConnection, PATREON_QUOTA_STALE_MS, Tier } from '@app/models';
import { invalidatePatreonQuotaCache, invalidateTierCache } from '@app/services/quota/effectiveQuota';
import {
  buildSmartSearchHash,
  checkSmartSearchQuota,
  consumeSmartSearchQuota,
  isComprehensionLevelAllowed,
  resolveSmartSearchAccess,
  resolveUserSmartSearchAccess,
} from '@app/services/vocabulary/quota';

describe('smart search quota & gating', () => {
  it('allows the i+N filter for Seed and admin, and denies a free reader', () => {
    const free = resolveSmartSearchAccess({ role: 'USER' }, []);
    expect(free).toEqual({ unlimited: false });
    expect(isComprehensionLevelAllowed(free, 0)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 1)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 2)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 3)).toBe(false);

    const roleOnly = resolveSmartSearchAccess({ role: 'PATREON' }, []);
    expect(roleOnly).toEqual({ unlimited: false });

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

const SEED = '22710324';
const FLOWER = '28118736';
const NADESHIKO = '30077695';
const READER_ID = 501;

const paidTiers = [
  { id: 'free', displayName: 'Free', monthlyQuotaLimit: 5000, patreonTierId: null, features: [] },
  { id: 'plus', displayName: 'Seed', monthlyQuotaLimit: 15_000, patreonTierId: SEED, features: ['smart-search'] },
  { id: 'pro', displayName: 'Flower', monthlyQuotaLimit: 30_000, patreonTierId: FLOWER, features: ['smart-search'] },
  {
    id: 'max',
    displayName: 'Nadeshiko',
    monthlyQuotaLimit: 60_000,
    patreonTierId: NADESHIKO,
    features: ['smart-search'],
  },
] as unknown as Tier[];

describe('resolveUserSmartSearchAccess', () => {
  let membership: { patronStatus: string; entitledTierIds: string[]; membershipCheckedAt: Date } | null = null;

  beforeEach(() => {
    membership = null;
    invalidateTierCache();
    invalidatePatreonQuotaCache(READER_ID);
    vi.spyOn(Tier, 'find').mockResolvedValue(paidTiers);
    vi.spyOn(PatreonConnection, 'findOne').mockImplementation(async () => membership as never);
  });

  afterEach(() => {
    invalidateTierCache();
    invalidatePatreonQuotaCache(READER_ID);
    vi.restoreAllMocks();
  });

  async function accessFor(tierId: string, role = 'USER') {
    invalidatePatreonQuotaCache(READER_ID);
    return resolveUserSmartSearchAccess({ id: READER_ID, role, tierId });
  }

  it.each([
    ['Seed', SEED],
    ['Flower', FLOWER],
    ['Nadeshiko', NADESHIKO],
  ])(
    'allows i+0 through i+3 for an active %s member whose account tier is still Free',
    async (_name, patreonTierId) => {
      membership = {
        patronStatus: 'active_patron',
        entitledTierIds: [patreonTierId],
        membershipCheckedAt: new Date(),
      };
      const access = await accessFor('free');
      expect(access).toEqual({ unlimited: true });
      for (const level of [0, 1, 2, 3] as const) expect(isComprehensionLevelAllowed(access, level)).toBe(true);
    },
  );

  it('refuses a free account, a declined membership, a lapsed membership, and a stale check', async () => {
    expect(await resolveUserSmartSearchAccess({ id: READER_ID, role: 'USER', tierId: 'free' })).toEqual({
      unlimited: false,
    });

    membership = {
      patronStatus: 'declined_patron',
      entitledTierIds: [SEED],
      membershipCheckedAt: new Date(),
    };
    expect(await accessFor('free')).toEqual({ unlimited: false });

    membership = {
      patronStatus: 'former_patron',
      entitledTierIds: [NADESHIKO],
      membershipCheckedAt: new Date(),
    };
    expect(await accessFor('free')).toEqual({ unlimited: false });

    membership = {
      patronStatus: 'active_patron',
      entitledTierIds: [FLOWER],
      membershipCheckedAt: new Date(Date.now() - PATREON_QUOTA_STALE_MS - 1),
    };
    expect(await accessFor('free')).toEqual({ unlimited: false });
  });

  it('still allows an admin, and an admin-assigned paid tier with no Patreon link', async () => {
    expect(await accessFor('free', 'ADMIN')).toEqual({ unlimited: true });
    expect(await accessFor('plus', 'USER')).toEqual({ unlimited: true });
  });
});
