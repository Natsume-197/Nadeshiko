import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { ADMIN_OVERVIEW_CACHE } from '@app/controllers/adminDashboardController';
import { type PatreonMemberSyncInput, syncPatreonMember } from '@app/services/patreon/autoLink';
import { PATREON_CAMPAIGN_CACHE } from '@app/services/patreon/campaign';
import { type PatreonResource, relationshipTierIds } from '@app/services/patreon/jsonapi';
import { config } from '@config/config';
import { logger } from '@config/log';
import { Cache } from '@lib/cache';
import { WEBHOOK_PATREON_PATH } from './paths';

export { WEBHOOK_PATREON_PATH };

const SUPPORTED_EVENTS = new Set([
  'members:pledge:create',
  'members:pledge:update',
  'members:pledge:delete',
  'members:create',
  'members:update',
  'members:delete',
]);

const DELETE_EVENTS = new Set(['members:pledge:delete', 'members:delete']);

interface PatreonWebhookPayload {
  data?: PatreonResource;
  included?: PatreonResource[];
}

function headerValue(req: Request, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** Verify Patreon's `X-Patreon-Signature` header (hex-encoded HMAC-MD5 of the raw request body). */
export function verifyPatreonSignature(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature || !secret) return false;
  const normalized = signature.trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(normalized)) return false;
  const expected = createHmac('md5', secret).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(normalized, 'utf8'), Buffer.from(expected, 'utf8'));
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Parse a Patreon v2 member webhook payload into a normalized sync input, or null if not a member payload. */
export function parsePatreonWebhookMember(
  payload: PatreonWebhookPayload,
  eventName: string,
): PatreonMemberSyncInput | null {
  const data = payload.data;
  if (data?.type !== 'member' || typeof data.id !== 'string' || !data.id) return null;

  const userRel = data.relationships?.user?.data;
  const patreonUserId = userRel && !Array.isArray(userRel) && typeof userRel.id === 'string' ? userRel.id : null;
  if (!patreonUserId) return null;

  const campaignRel = data.relationships?.campaign?.data;
  const campaignId =
    campaignRel && !Array.isArray(campaignRel) && typeof campaignRel.id === 'string' ? campaignRel.id : null;

  const includedUser = (payload.included ?? []).find((item) => item.type === 'user' && item.id === patreonUserId);
  const attrs = data.attributes ?? {};
  const userAttrs = includedUser?.attributes ?? {};

  const isDelete = DELETE_EVENTS.has(eventName);
  const rawStatus = str(attrs.patron_status);
  const patronStatus =
    isDelete && rawStatus === 'active_patron' ? 'former_patron' : (rawStatus ?? (isDelete ? 'former_patron' : null));
  const entitledAmountCents = isDelete ? 0 : (num(attrs.currently_entitled_amount_cents) ?? 0);
  const entitledTierIds = isDelete ? [] : relationshipTierIds(data, 'currently_entitled_tiers');

  return {
    patreonUserId,
    memberId: data.id,
    campaignId,
    fullName: str(attrs.full_name) ?? str(userAttrs.full_name),
    email: str(attrs.email) ?? str(userAttrs.email),
    patronStatus,
    entitledAmountCents,
    entitledTierIds,
  };
}

/**
 * Fail closed on Patreon webhook deliveries: missing secret returns 503, invalid HMAC-MD5 signature returns 401,
 * and valid deliveries that match no account still return 200 so Patreon does not retry indefinitely.
 * Kept out of OpenAPI.
 */
export async function handlePatreonWebhook(req: Request, res: Response): Promise<void> {
  const secret = config.PATREON_WEBHOOK_SECRET;
  if (!secret) {
    logger.warn('Refused a Patreon webhook delivery: PATREON_WEBHOOK_SECRET is not configured');
    res.status(503).json({ error: 'no_secret' });
    return;
  }

  const rawBody = Buffer.isBuffer(req.body)
    ? req.body
    : typeof req.body === 'string'
      ? Buffer.from(req.body, 'utf8')
      : null;
  if (!rawBody) {
    logger.warn('Refused a Patreon webhook delivery: missing raw body');
    res.status(400).json({ error: 'unparseable' });
    return;
  }

  const signature = headerValue(req, 'x-patreon-signature');
  if (!verifyPatreonSignature(rawBody, signature, secret)) {
    logger.warn('Refused a Patreon webhook delivery: invalid X-Patreon-Signature');
    res.status(401).json({ error: 'unauthenticated' });
    return;
  }

  const eventName = headerValue(req, 'x-patreon-event')?.trim() ?? '';
  if (!SUPPORTED_EVENTS.has(eventName)) {
    logger.info({ 'patreon.event': eventName }, 'Ignoring unsupported Patreon webhook event');
    res.status(200).json({ received: false, ignored: true });
    return;
  }

  let payload: PatreonWebhookPayload;
  try {
    const parsed: unknown = JSON.parse(rawBody.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    payload = parsed as PatreonWebhookPayload;
  } catch {
    logger.warn({ 'patreon.event': eventName }, 'Refused a Patreon webhook delivery: invalid JSON');
    res.status(400).json({ error: 'unparseable' });
    return;
  }

  const member = parsePatreonWebhookMember(payload, eventName);
  if (!member) {
    logger.warn({ 'patreon.event': eventName }, 'Ignoring Patreon webhook without member/user linkage');
    res.status(200).json({ received: false, ignored: true });
    return;
  }

  const result = await syncPatreonMember(member);
  Cache.invalidate(PATREON_CAMPAIGN_CACHE);
  if (result.action === 'updated' || result.action === 'auto_linked') {
    Cache.invalidate(ADMIN_OVERVIEW_CACHE);
  }

  logger.info(
    {
      'patreon.event': eventName,
      'patreon.action': result.action,
      patreonUserId: member.patreonUserId,
      ...('userId' in result ? { userId: result.userId } : {}),
    },
    'Processed Patreon webhook delivery',
  );

  res.status(200).json({ received: true, action: result.action });
}
