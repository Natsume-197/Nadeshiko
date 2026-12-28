import type { EntityManager } from 'typeorm';
import { User } from '@app/models';
import { logger } from '@config/log';

export const ADMIN_AUDIT_ACTIONS = [
  'user.role',
  'user.quota',
  'user.ban',
  'user.unban',
  'user.impersonate',
  'user.sessions_revoked',
  'user.deleted',
  'patreon.unlinked',
  'feedback.handled',
  'feedback.reopened',
  'anki.stopped',
  'anki.resumed',
] as const;

export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

export interface AdminAuditEntry {
  actorId: number | null;
  action: AdminAuditAction;
  targetUserId?: number | null;
  /** The account's email (or another label) at the time, so the line still reads after the account is gone. */
  targetLabel?: string | null;
  details?: Record<string, unknown>;
}

/** Records one admin action. Never throws: the action already happened, and a lost audit line must not turn it into a
 * failed request; the structured log keeps a copy either way. */
export async function recordAdminAction(entry: AdminAuditEntry, manager?: EntityManager): Promise<void> {
  try {
    await (manager ?? User.getRepository().manager).query(
      `INSERT INTO "AdminAuditLog" (actor_id, action, target_user_id, target_label, details)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        entry.actorId,
        entry.action,
        entry.targetUserId ?? null,
        entry.targetLabel?.slice(0, 320) ?? null,
        JSON.stringify(entry.details ?? {}),
      ],
    );
  } catch (error) {
    logger.error(
      { err: error, action: entry.action, 'target.id': entry.targetUserId },
      'Could not record admin action',
    );
  }
}

/** The email an account has now, for `targetLabel`; null when it no longer exists. */
export async function accountLabel(userId: number): Promise<string | null> {
  const [row]: { email: string }[] = await User.getRepository().manager.query(
    `SELECT email FROM "User" WHERE id = $1`,
    [userId],
  );
  return row?.email ?? null;
}
