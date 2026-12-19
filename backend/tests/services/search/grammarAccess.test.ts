import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataSource, type DataSourceOptions } from 'typeorm';
import type { Request } from 'express';
import { ApiKeyKind, AuthType, User } from '@app/models';
import { UserRoleType } from '@app/models/User';
import { claimGrammarComboTrial, grammarComboKey, resolveGrammarAccess } from '@app/services/search/grammarAccess';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { seedCoreFixtures, type CoreFixtures } from '../../fixtures/core';

const { optionalSessionUserId, canUseCustomTheme } = vi.hoisted(() => ({
  optionalSessionUserId: vi.fn(),
  canUseCustomTheme: vi.fn(),
}));
vi.mock('@app/middleware/authentication', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/middleware/authentication')>()),
  resolveOptionalSessionUserId: optionalSessionUserId,
}));
vi.mock('@app/services/themes/customTheme', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/themes/customTheme')>()),
  canUseCustomTheme,
}));

setupTestSuite();

beforeEach(() => {
  optionalSessionUserId.mockReset();
  canUseCustomTheme.mockReset();
});

let core: CoreFixtures;
beforeAll(async () => {
  core = await seedCoreFixtures();
});

const serviceKeyRequest = (cookie?: string) =>
  ({
    auth: { type: AuthType.API_KEY, apiKey: { kind: ApiKeyKind.SERVICE, permissions: [] } },
    // The SERVICE key's owner: never the reader.
    user: { id: 999_999, role: UserRoleType.ADMIN },
    headers: cookie ? { cookie } : {},
  }) as unknown as Request;

describe('resolveGrammarAccess', () => {
  it('behind the site’s SERVICE key with no session is an anonymous reader, not the key’s owner', async () => {
    optionalSessionUserId.mockResolvedValue(null);

    expect(await resolveGrammarAccess(serviceKeyRequest())).toEqual({ patron: false, userId: null, viaWeb: true });
  });

  it('behind the SERVICE key with a session is that reader, patron or not', async () => {
    optionalSessionUserId.mockResolvedValue(core.users.regular.id);
    canUseCustomTheme.mockResolvedValue(true);

    expect(await resolveGrammarAccess(serviceKeyRequest('session=x'))).toEqual({
      patron: true,
      userId: core.users.regular.id,
      viaWeb: true,
    });
    expect(canUseCustomTheme).toHaveBeenCalledWith(expect.objectContaining({ id: core.users.regular.id }));
  });

  it('a browser session is the site; a reader’s own API key is not', async () => {
    canUseCustomTheme.mockResolvedValue(false);
    const user = { id: core.users.regular.id, role: UserRoleType.USER } as User;

    expect(await resolveGrammarAccess({ auth: { type: AuthType.SESSION }, user } as unknown as Request)).toEqual({
      patron: false,
      userId: user.id,
      viaWeb: true,
    });
    expect(
      await resolveGrammarAccess({
        auth: { type: AuthType.API_KEY, apiKey: { kind: ApiKeyKind.USER, permissions: [] } },
        user,
      } as unknown as Request),
    ).toEqual({ patron: false, userId: user.id, viaWeb: false });
  });
});

describe('grammarComboKey', () => {
  it('is the same for the same points in any order, and tells required from ruled out', () => {
    expect(grammarComboKey(['b', 'a'], [])).toBe(grammarComboKey(['a', 'b'], []));
    expect(grammarComboKey(['a'], ['b'])).not.toBe(grammarComboKey(['a', 'b'], []));
  });
});

describe('claimGrammarComboTrial', () => {
  const day = new Date('2026-12-05T10:00:00Z');

  it('grants up to five distinct combinations a day, keeps granting them, and refuses a sixth the same day', async () => {
    const userId = core.users.regular.id;

    for (const key of ['a,b|', 'a,c|', 'a,d|', 'a,e|', 'a,f|']) {
      expect(await claimGrammarComboTrial(TestDataSource, userId, key, day)).toBe(true);
    }
    // Re-running an already-claimed combo (paging, stats, reload) still works.
    expect(await claimGrammarComboTrial(TestDataSource, userId, 'a,b|', day)).toBe(true);
    expect(await claimGrammarComboTrial(TestDataSource, userId, 'a,g|', day)).toBe(false);
  });

  it('starts again the next UTC day, and is per reader', async () => {
    const { regular, kevin: other } = core.users;
    for (const key of ['a,b|', 'a,c|', 'a,d|', 'a,e|', 'a,f|']) {
      await claimGrammarComboTrial(TestDataSource, regular.id, key, day);
    }

    expect(await claimGrammarComboTrial(TestDataSource, regular.id, 'a,g|', new Date('2026-12-06T00:00:01Z'))).toBe(
      true,
    );
    expect(await claimGrammarComboTrial(TestDataSource, other.id, 'a,g|', day)).toBe(true);
  });

  // Each test shares one connection inside a rolled-back transaction, so claims made at the same moment need a pool
  // of their own. They write to a day nothing else uses and delete it afterwards.
  describe('made at the same moment', () => {
    const raceDay = new Date('2031-01-07T10:00:00Z');
    let pool: DataSource;
    beforeAll(async () => {
      pool = await new DataSource({ ...TestDataSource.options, extra: { max: 8 } } as DataSourceOptions).initialize();
    });
    afterEach(async () => {
      await pool.query('DELETE FROM "GrammarComboTrial" WHERE usage_date = $1::date', ['2031-01-07']);
    });
    afterAll(async () => {
      await pool.destroy();
    });

    // Search and stats ask for the same new combination at once. The first claim is still uncommitted when the
    // second one starts; the second used to see no row, lose the insert to the first and answer false.
    it('grants a combination another request is claiming', async () => {
      const userId = core.users.regular.id;
      const first = pool.createQueryRunner();
      await first.connect();
      await first.startTransaction();
      try {
        expect(await claimGrammarComboTrial(first.manager, userId, 'a,b|', raceDay)).toBe(true);
        const second = claimGrammarComboTrial(pool, userId, 'a,b|', raceDay);
        await new Promise((resolve) => setTimeout(resolve, 200));
        await first.commitTransaction();
        expect(await second).toBe(true);
      } finally {
        if (first.isTransactionActive) await first.rollbackTransaction();
        await first.release();
      }
    });

    it('grants five of six new combinations', async () => {
      const userId = core.users.regular.id;
      const keys = ['a,b|', 'a,c|', 'a,d|', 'a,e|', 'a,f|', 'a,g|'];
      const granted = await Promise.all(keys.map((key) => claimGrammarComboTrial(pool, userId, key, raceDay)));
      expect(granted.filter(Boolean)).toHaveLength(5);
    });
  });
});
