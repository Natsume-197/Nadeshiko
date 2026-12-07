import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import {
  buildSmartSearchHash,
  checkSmartSearchQuota,
  consumeSmartSearchQuota,
  grantSmartSearchTrial,
  isComprehensionLevelAllowed,
  resolveSmartSearchAccess,
} from '@app/services/vocabulary/quota';

describe('smart search quota & gating', () => {
  it('grants unlimited access to tiers with smart-search feature, admins, or active trial', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const future = new Date('2026-12-08T00:00:00Z');
    const past = new Date('2026-11-20T00:00:00Z');

    const free = resolveSmartSearchAccess({ role: 'USER', smartSearchTrialEndsAt: null }, [], now, false);
    expect(free).toEqual({
      unlimited: false,
      betaOpen: false,
      trialActive: false,
      trialAvailable: true,
      trialEndsAt: null,
    });
    expect(isComprehensionLevelAllowed(free, 0)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 1)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 2)).toBe(false);
    expect(isComprehensionLevelAllowed(free, 3)).toBe(false);

    const beta = resolveSmartSearchAccess({ role: 'USER', smartSearchTrialEndsAt: null }, [], now, true);
    expect(beta).toEqual({
      unlimited: true,
      betaOpen: true,
      trialActive: false,
      trialAvailable: false,
      trialEndsAt: null,
    });
    expect(isComprehensionLevelAllowed(beta, 0)).toBe(true);
    expect(isComprehensionLevelAllowed(beta, 1)).toBe(true);
    expect(isComprehensionLevelAllowed(beta, 3)).toBe(true);

    const seed = resolveSmartSearchAccess(
      { role: 'PATREON', smartSearchTrialEndsAt: null },
      ['smart-search'],
      now,
      false,
    );
    expect(seed.unlimited).toBe(true);
    expect(seed.trialAvailable).toBe(false);
    expect(isComprehensionLevelAllowed(seed, 3)).toBe(true);

    const trial = resolveSmartSearchAccess({ role: 'USER', smartSearchTrialEndsAt: future }, [], now, false);
    expect(trial.unlimited).toBe(true);
    expect(trial.trialActive).toBe(true);
    expect(trial.trialAvailable).toBe(false);
    expect(isComprehensionLevelAllowed(trial, 1)).toBe(true);

    const expired = resolveSmartSearchAccess({ role: 'USER', smartSearchTrialEndsAt: past }, [], now, false);
    expect(expired.unlimited).toBe(false);
    expect(expired.trialActive).toBe(false);
    expect(expired.trialAvailable).toBe(false);
    expect(isComprehensionLevelAllowed(expired, 1)).toBe(false);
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

  it('checks, consumes daily quota, and grants one-time 7-day trial', async () => {
    const now = new Date('2026-12-01T12:00:00Z');
    const trialEnd = new Date('2026-12-08T12:00:00Z');
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 10, has_hash: false }])
      .mockResolvedValueOnce([{ count: 1, has_hash: true }])
      .mockResolvedValueOnce([{ smart_search_trial_ends_at: trialEnd }])
      .mockResolvedValueOnce([]);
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

    expect(await grantSmartSearchTrial(ds, 7, now)).toEqual(trialEnd);
    expect(await grantSmartSearchTrial(ds, 7, now)).toBeNull();
  });
});
