import type { ListAdminFeedback, UpdateAdminFeedback } from 'generated/routes/admin';
import type { t_AdminFeedback } from 'generated/models';
import { Feedback } from '@app/models';
import { NotFoundError } from '@app/errors';
import { assertUser } from '@app/middleware/authentication';
import { config } from '@config/config';
import { logger } from '@config/log';
import { Cache } from '@lib/cache';
import { ADMIN_OVERVIEW_CACHE } from '@app/controllers/adminDashboardController';
import { recordAdminAction } from '@app/services/admin/auditLog';

/** PostHog's app lives on the ingest host minus `.i`; its `/replay/<id>` path redirects into the current project. */
function replayUrl(sessionId: string | null | undefined): string | null {
  if (!sessionId) return null;
  const appHost = config.POSTHOG_HOST.replace('.i.posthog.com', '.posthog.com').replace(/\/+$/, '');
  return `${appHost}/replay/${encodeURIComponent(sessionId)}`;
}

interface FeedbackRow {
  id: number;
  body: string;
  email: string | null;
  userId: number | null;
  username: string | null;
  pagePath: string | null;
  locale: string | null;
  country: string | null;
  userAgent: string | null;
  appVersion: string | null;
  posthogSessionId: string | null;
  createdAt: Date;
  handledAt: Date | null;
}

const COLUMNS = `
  f.id, f.body, f.email, f.user_id AS "userId", u.username,
  f.page_path AS "pagePath", f.locale, f.country, f.user_agent AS "userAgent",
  f.app_version AS "appVersion", f.posthog_session_id AS "posthogSessionId",
  f.created_at AS "createdAt", f.handled_at AS "handledAt"`;

function toDTO(row: FeedbackRow): t_AdminFeedback {
  return {
    id: row.id,
    body: row.body,
    email: row.email,
    userId: row.userId,
    username: row.username,
    pagePath: row.pagePath,
    locale: row.locale,
    country: row.country,
    userAgent: row.userAgent,
    appVersion: row.appVersion,
    replayUrl: replayUrl(row.posthogSessionId),
    createdAt: new Date(row.createdAt).toISOString(),
    handledAt: row.handledAt ? new Date(row.handledAt).toISOString() : null,
  };
}

const db = () => Feedback.getRepository().manager;

export const listAdminFeedback: ListAdminFeedback = async ({ query }, respond) => {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  const status = query.status ?? 'open';
  if (status === 'open') conditions.push('f.handled_at IS NULL');
  if (status === 'handled') conditions.push('f.handled_at IS NOT NULL');

  const search = query.search?.trim();
  if (search) {
    params.push(`%${search}%`);
    const p = `$${params.length}`;
    conditions.push(`(f.body ILIKE ${p} OR f.email ILIKE ${p} OR f.page_path ILIKE ${p})`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = query.limit ?? 25;
  const offset = query.offset ?? 0;

  const [rows, totals]: [FeedbackRow[], { total: number; open: number }[]] = await Promise.all([
    db().query(
      `SELECT ${COLUMNS}
        FROM "Feedback" f
        LEFT JOIN "User" u ON u.id = f.user_id
        ${where}
        ORDER BY f.created_at DESC, f.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    ),
    db().query(
      `SELECT
          (SELECT COUNT(*)::int FROM "Feedback" f ${where}) AS total,
          (SELECT COUNT(*)::int FROM "Feedback" WHERE handled_at IS NULL) AS open`,
      params,
    ),
  ]);

  return respond.with200().body({
    items: rows.map(toDTO),
    total: Number(totals[0]?.total ?? 0),
    openCount: Number(totals[0]?.open ?? 0),
  });
};

export const updateAdminFeedback: UpdateAdminFeedback = async ({ params, body }, respond, req) => {
  const actor = assertUser(req);

  const [, affected]: [unknown, number] = await db().query(
    `UPDATE "Feedback" SET handled_at = ${body.handled ? 'COALESCE(handled_at, now())' : 'NULL'} WHERE id = $1`,
    [params.feedbackId],
  );
  if (!affected) throw new NotFoundError(`Feedback with ID ${params.feedbackId} not found`);

  Cache.invalidate(ADMIN_OVERVIEW_CACHE);
  logger.info(
    { event: 'admin.feedback.updated', 'actor.id': actor.id, 'feedback.id': params.feedbackId, handled: body.handled },
    'Feedback triaged',
  );

  const [row]: FeedbackRow[] = await db().query(
    `SELECT ${COLUMNS} FROM "Feedback" f LEFT JOIN "User" u ON u.id = f.user_id WHERE f.id = $1`,
    [params.feedbackId],
  );
  await recordAdminAction({
    actorId: actor.id,
    action: body.handled ? 'feedback.handled' : 'feedback.reopened',
    targetUserId: row?.userId ?? null,
    targetLabel: row?.email ?? null,
    details: { feedbackId: params.feedbackId },
  });

  return respond.with200().body(toDTO(row as FeedbackRow));
};
