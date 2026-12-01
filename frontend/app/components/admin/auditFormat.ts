import type { AdminAuditEntry } from '@brigadasos/nadeshiko-sdk';

type Translate = (key: string, params?: Record<string, unknown>) => string;
type FormatNumber = (n: number) => string;

/** i18n key of an action: `user.role` → `adminAudit.actions.user_role`. */
export function auditActionKey(action: string): string {
  return `adminAudit.actions.${action.replace(/\./g, '_')}`;
}

const num = (value: unknown, formatNumber: FormatNumber) => (typeof value === 'number' ? formatNumber(value) : '—');

/** One short line of what changed, from the entry's details; empty when there is nothing to add. */
export function auditSummary(entry: AdminAuditEntry, t: Translate, formatNumber: FormatNumber): string {
  const d = (entry.details ?? {}) as Record<string, unknown>;
  switch (entry.action) {
    case 'user.role':
      return `${t(`accountSettings.dashboard.roles.${d.from}`)} → ${t(`accountSettings.dashboard.roles.${d.to}`)}`;
    case 'user.quota': {
      const before = (d.before ?? {}) as Record<string, unknown>;
      const after = (d.after ?? {}) as Record<string, unknown>;
      return `${num(before.limit, formatNumber)} → ${num(after.limit, formatNumber)}`;
    }
    case 'user.ban': {
      const seconds = typeof d.expiresInSeconds === 'number' ? d.expiresInSeconds : 0;
      const length = t(`adminUsers.banDays.${Math.round(seconds / 86_400)}`);
      return [length, typeof d.reason === 'string' ? d.reason : null].filter(Boolean).join(' · ');
    }
    case 'user.sessions_revoked':
      return num(d.revoked, formatNumber);
    case 'feedback.handled':
    case 'feedback.reopened':
      return typeof d.feedbackId === 'number' ? `#${d.feedbackId}` : '';
    default:
      return '';
  }
}
