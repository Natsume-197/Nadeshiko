import { createHmac } from 'node:crypto';
import express from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from '../../helpers/http';

const mocks = vi.hoisted(() => ({
  secret: 'patreon-webhook-test-secret' as string | undefined,
  syncPatreonMember: vi.fn(),
  cacheInvalidate: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
}));

vi.mock('@config/config', () => ({
  config: {
    get PATREON_WEBHOOK_SECRET() {
      return mocks.secret;
    },
  },
}));
vi.mock('@app/services/patreon/autoLink', () => ({
  syncPatreonMember: mocks.syncPatreonMember,
}));
vi.mock('@app/services/patreon/campaign', () => ({
  PATREON_CAMPAIGN_CACHE: 'patreonCampaignMembers',
}));
vi.mock('@app/controllers/adminDashboardController', () => ({
  ADMIN_OVERVIEW_CACHE: 'adminOverview',
}));
vi.mock('@lib/cache', () => ({
  Cache: { invalidate: mocks.cacheInvalidate },
}));
vi.mock('@config/log', () => ({
  logger: { warn: mocks.warn, info: mocks.info, error: vi.fn(), debug: vi.fn() },
}));

import { handlePatreonWebhook, verifyPatreonSignature } from '@app/controllers/webhooks/patreonController';
import { WEBHOOK_PATREON_PATH } from '@app/controllers/webhooks/paths';

function buildApp() {
  const app = express();
  app.use(WEBHOOK_PATREON_PATH, express.raw({ type: '*/*', limit: '256kb' }));
  app.post(WEBHOOK_PATREON_PATH, handlePatreonWebhook);
  return app;
}

function sign(body: string, secret = 'patreon-webhook-test-secret'): string {
  return createHmac('md5', secret).update(Buffer.from(body, 'utf8')).digest('hex');
}

function sampleMemberPayload(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    data: {
      id: 'member-101',
      type: 'member',
      attributes: {
        email: 'Patron@Example.com',
        full_name: 'Hana Tanaka',
        patron_status: 'active_patron',
        currently_entitled_amount_cents: 1000,
        ...overrides,
      },
      relationships: {
        user: { data: { id: 'patreon-user-42', type: 'user' } },
        campaign: { data: { id: '10874870', type: 'campaign' } },
        currently_entitled_tiers: { data: [{ id: '28118736', type: 'tier' }] },
      },
    },
    included: [
      { id: 'patreon-user-42', type: 'user', attributes: { full_name: 'Hana Tanaka', email: 'Patron@Example.com' } },
    ],
  });
}

describe('handlePatreonWebhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.secret = 'patreon-webhook-test-secret';
    mocks.syncPatreonMember.mockResolvedValue({ action: 'auto_linked', userId: 7 });
  });

  it('verifies valid HMAC-MD5 signatures and rejects tampered or malformed ones', () => {
    const raw = Buffer.from('{"hello":"world"}', 'utf8');
    const valid = sign('{"hello":"world"}');
    expect(verifyPatreonSignature(raw, valid, 'patreon-webhook-test-secret')).toBe(true);
    expect(verifyPatreonSignature(raw, valid.toUpperCase(), 'patreon-webhook-test-secret')).toBe(true);
    expect(verifyPatreonSignature(raw, 'not-hex', 'patreon-webhook-test-secret')).toBe(false);
    expect(verifyPatreonSignature(raw, sign('{"hello":"tampered"}'), 'patreon-webhook-test-secret')).toBe(false);
    expect(verifyPatreonSignature(raw, undefined, 'patreon-webhook-test-secret')).toBe(false);
  });

  it('returns 503 fail-closed when PATREON_WEBHOOK_SECRET is not configured', async () => {
    mocks.secret = undefined;
    const body = sampleMemberPayload();

    const res = await request(buildApp())
      .post(WEBHOOK_PATREON_PATH)
      .set('Content-Type', 'application/json')
      .set('X-Patreon-Event', 'members:pledge:create')
      .set('X-Patreon-Signature', sign(body))
      .send(body);

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'no_secret' });
    expect(mocks.syncPatreonMember).not.toHaveBeenCalled();
  });

  it('returns 401 when X-Patreon-Signature is missing or invalid', async () => {
    const body = sampleMemberPayload();

    const missing = await request(buildApp())
      .post(WEBHOOK_PATREON_PATH)
      .set('Content-Type', 'application/json')
      .set('X-Patreon-Event', 'members:pledge:create')
      .send(body);
    expect(missing.status).toBe(401);

    const wrong = await request(buildApp())
      .post(WEBHOOK_PATREON_PATH)
      .set('Content-Type', 'application/json')
      .set('X-Patreon-Event', 'members:pledge:create')
      .set('X-Patreon-Signature', sign(body, 'wrong-secret'))
      .send(body);
    expect(wrong.status).toBe(401);
    expect(mocks.syncPatreonMember).not.toHaveBeenCalled();
  });

  it('ignores unsupported events with 200 after verifying signature', async () => {
    const body = JSON.stringify({ data: { id: '1', type: 'post' } });

    const res = await request(buildApp())
      .post(WEBHOOK_PATREON_PATH)
      .set('Content-Type', 'application/json')
      .set('X-Patreon-Event', 'posts:publish')
      .set('X-Patreon-Signature', sign(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: false, ignored: true });
    expect(mocks.syncPatreonMember).not.toHaveBeenCalled();
  });

  it('returns 400 for signed but unparseable JSON payloads', async () => {
    const body = '{invalid-json';

    const res = await request(buildApp())
      .post(WEBHOOK_PATREON_PATH)
      .set('Content-Type', 'application/json')
      .set('X-Patreon-Event', 'members:pledge:create')
      .set('X-Patreon-Signature', sign(body))
      .send(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'unparseable' });
  });

  it('syncs a valid members:pledge:create delivery and invalidates caches', async () => {
    const body = sampleMemberPayload();

    const res = await request(buildApp())
      .post(WEBHOOK_PATREON_PATH)
      .set('Content-Type', 'application/json')
      .set('X-Patreon-Event', 'members:pledge:create')
      .set('X-Patreon-Signature', sign(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, action: 'auto_linked' });
    expect(mocks.syncPatreonMember).toHaveBeenCalledWith({
      patreonUserId: 'patreon-user-42',
      memberId: 'member-101',
      campaignId: '10874870',
      fullName: 'Hana Tanaka',
      email: 'Patron@Example.com',
      patronStatus: 'active_patron',
      entitledAmountCents: 1000,
      entitledTierIds: ['28118736'],
    });
    expect(mocks.cacheInvalidate).toHaveBeenCalledWith('patreonCampaignMembers');
    expect(mocks.cacheInvalidate).toHaveBeenCalledWith('adminOverview');
  });

  it('clears entitlement and marks former_patron on members:pledge:delete', async () => {
    mocks.syncPatreonMember.mockResolvedValue({ action: 'updated', userId: 7 });
    const body = sampleMemberPayload({ patron_status: 'active_patron', currently_entitled_amount_cents: 1000 });

    const res = await request(buildApp())
      .post(WEBHOOK_PATREON_PATH)
      .set('Content-Type', 'application/json')
      .set('X-Patreon-Event', 'members:pledge:delete')
      .set('X-Patreon-Signature', sign(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(mocks.syncPatreonMember).toHaveBeenCalledWith(
      expect.objectContaining({
        patreonUserId: 'patreon-user-42',
        patronStatus: 'former_patron',
        entitledAmountCents: 0,
        entitledTierIds: [],
      }),
    );
  });
});
