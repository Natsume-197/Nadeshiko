import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const savedRows: Record<string, unknown>[] = [];
  const qb = {
    select: vi.fn(),
    where: vi.fn(),
    andWhere: vi.fn(),
    getOne: vi.fn(),
  };
  qb.select.mockReturnValue(qb);
  qb.where.mockReturnValue(qb);
  qb.andWhere.mockReturnValue(qb);

  return {
    savedRows,
    qb,
    findOneBy: vi.fn(),
    create: vi.fn((attrs: Record<string, unknown>) => ({
      ...attrs,
      async save() {
        savedRows.push(this);
        return this;
      },
    })),
    invalidateQuota: vi.fn(),
    warnOnUnmatchedTiers: vi.fn(),
    fetchCampaignMembers: vi.fn(),
    isPatreonCreatorConfigured: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
  };
});

vi.mock('@config/config', () => ({
  config: {
    PATREON_CAMPAIGN_ID: '10874870',
  },
}));
vi.mock('@config/log', () => ({
  logger: { warn: mocks.warn, info: mocks.info, error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@app/models', () => ({
  PatreonConnection: {
    findOneBy: mocks.findOneBy,
    create: mocks.create,
  },
  User: {
    createQueryBuilder: vi.fn(() => mocks.qb),
  },
}));
vi.mock('@app/services/quota/effectiveQuota', () => ({
  invalidatePatreonQuotaCache: mocks.invalidateQuota,
}));
vi.mock('@app/services/patreon/connection', () => ({
  warnOnUnmatchedTiers: mocks.warnOnUnmatchedTiers,
}));
vi.mock('@app/services/patreon/campaign', () => ({
  fetchCampaignMembers: mocks.fetchCampaignMembers,
  isPatreonCreatorConfigured: mocks.isPatreonCreatorConfigured,
}));

import { syncPatreonMember, tryAutoLinkPatreonByEmail } from '@app/services/patreon/autoLink';

function baseInput(overrides: Partial<Parameters<typeof syncPatreonMember>[0]> = {}) {
  return {
    patreonUserId: 'patreon-42',
    memberId: 'member-1',
    campaignId: '10874870',
    fullName: 'Hana',
    email: 'Hana@Example.com',
    patronStatus: 'active_patron',
    entitledAmountCents: 1000,
    entitledTierIds: ['28118736'],
    ...overrides,
  };
}

describe('syncPatreonMember', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.savedRows.length = 0;
    mocks.qb.select.mockReturnValue(mocks.qb);
    mocks.qb.where.mockReturnValue(mocks.qb);
    mocks.qb.andWhere.mockReturnValue(mocks.qb);
    mocks.qb.getOne.mockResolvedValue(null);
    mocks.findOneBy.mockResolvedValue(null);
    mocks.isPatreonCreatorConfigured.mockReturnValue(true);
  });

  it('ignores events from another Patreon campaign', async () => {
    const result = await syncPatreonMember(baseInput({ campaignId: '99999999' }));

    expect(result).toEqual({ action: 'ignored_campaign' });
    expect(mocks.findOneBy).not.toHaveBeenCalled();
  });

  it('updates an existing connection and invalidates its quota cache', async () => {
    const existing = {
      userId: 15,
      patreonUserId: 'patreon-42',
      linkSource: 'oauth',
      patronStatus: 'declined_patron',
      entitledAmountCents: 0,
      entitledTierIds: [],
      save: vi.fn(async function (this: Record<string, unknown>) {
        return this;
      }),
    };
    mocks.findOneBy.mockResolvedValueOnce(existing);

    const result = await syncPatreonMember(baseInput());

    expect(result).toEqual({ action: 'updated', userId: 15 });
    expect(existing.patronStatus).toBe('active_patron');
    expect(existing.entitledTierIds).toEqual(['28118736']);
    expect(existing.linkSource).toBe('oauth');
    expect(mocks.invalidateQuota).toHaveBeenCalledWith(15);
    expect(mocks.warnOnUnmatchedTiers).toHaveBeenCalledWith(existing);
  });

  it('auto-links an active patron to a verified active Nadeshiko user with the same email', async () => {
    mocks.findOneBy.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    mocks.qb.getOne.mockResolvedValueOnce({ id: 77, email: 'hana@example.com', isVerified: true, isActive: true });

    const result = await syncPatreonMember(baseInput());

    expect(result).toEqual({ action: 'auto_linked', userId: 77 });
    expect(mocks.qb.where).toHaveBeenCalledWith('LOWER(u.email) = :email', { email: 'hana@example.com' });
    expect(mocks.qb.andWhere).toHaveBeenCalledWith('u.is_verified = true');
    expect(mocks.qb.andWhere).toHaveBeenCalledWith('u.is_active = true');
    expect(mocks.savedRows[0]).toMatchObject({
      userId: 77,
      patreonUserId: 'patreon-42',
      linkSource: 'email_auto',
      accessTokenCiphertext: null,
      refreshTokenCiphertext: null,
      accessTokenExpiresAt: null,
      entitledTierIds: ['28118736'],
    });
    expect(mocks.invalidateQuota).toHaveBeenCalledWith(77);
  });

  it('does not auto-link non-active patrons or users without a verified account', async () => {
    expect(await syncPatreonMember(baseInput({ patronStatus: 'former_patron' }))).toEqual({ action: 'unmatched' });
    expect(mocks.qb.getOne).not.toHaveBeenCalled();

    expect(await syncPatreonMember(baseInput())).toEqual({ action: 'unmatched' });
    expect(mocks.savedRows).toHaveLength(0);
  });

  it('refuses to overwrite when the matched user already has a different Patreon link', async () => {
    mocks.findOneBy
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ userId: 77, patreonUserId: 'other-patreon-id' });
    mocks.qb.getOne.mockResolvedValueOnce({ id: 77, email: 'hana@example.com', isVerified: true, isActive: true });

    const result = await syncPatreonMember(baseInput());

    expect(result).toEqual({ action: 'conflict_existing_link', userId: 77 });
    expect(mocks.savedRows).toHaveLength(0);
  });
});

describe('tryAutoLinkPatreonByEmail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.savedRows.length = 0;
    mocks.findOneBy.mockResolvedValue(null);
    mocks.isPatreonCreatorConfigured.mockReturnValue(true);
  });

  it('creates an email_auto connection when a verified user email matches an active campaign member', async () => {
    mocks.fetchCampaignMembers.mockResolvedValueOnce({
      status: 'ok',
      errorMessage: null,
      fetchedAt: new Date().toISOString(),
      members: [
        {
          memberId: 'member-9',
          patreonUserId: 'patreon-9',
          fullName: 'Ren',
          email: 'Ren@Example.com',
          patronStatus: 'active_patron',
          entitledAmountCents: 500,
          monthlyAmountCents: 500,
          lifetimeSupportCents: 500,
          pledgeStart: null,
          lastChargeStatus: 'Paid',
          lastChargeDate: null,
          entitledTierIds: ['22710324'],
          patreonTierTitles: ['Seed'],
        },
      ],
    });

    const linked = await tryAutoLinkPatreonByEmail(55, 'ren@example.com');

    expect(linked).toMatchObject({
      userId: 55,
      patreonUserId: 'patreon-9',
      linkSource: 'email_auto',
      accessTokenCiphertext: null,
      entitledTierIds: ['22710324'],
    });
    expect(mocks.invalidateQuota).toHaveBeenCalledWith(55);
  });

  it('skips when the user already has a connection or no active campaign member matches', async () => {
    mocks.findOneBy.mockResolvedValueOnce({ userId: 55 });
    expect(await tryAutoLinkPatreonByEmail(55, 'ren@example.com')).toBeNull();
    expect(mocks.fetchCampaignMembers).not.toHaveBeenCalled();

    mocks.findOneBy.mockResolvedValueOnce(null);
    mocks.fetchCampaignMembers.mockResolvedValueOnce({
      status: 'ok',
      errorMessage: null,
      fetchedAt: null,
      members: [],
    });
    expect(await tryAutoLinkPatreonByEmail(55, 'ren@example.com')).toBeNull();
  });
});
