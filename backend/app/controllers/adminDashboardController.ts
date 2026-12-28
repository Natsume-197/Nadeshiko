import type { GetAdminOverview } from 'generated/routes/admin';
import type { t_AdminOverview } from 'generated/models';
import { User } from '@app/models';
import { Cache, createCacheNamespace } from '@lib/cache';
import { ON_HOLD } from '@app/services/anki/hold';
import { countSendsLast24h } from '@app/services/email/sendLog';

/** Short-lived cache for the admin launcher badges so rapid tab switches do not repeat aggregate scans. */
export const ADMIN_OVERVIEW_CACHE = createCacheNamespace('adminOverview');
const OVERVIEW_CACHE_TTL_MS = 30_000;

export const getAdminOverview: GetAdminOverview = async (_params, respond) => {
  const body = await Cache.getOrCompute<t_AdminOverview>(
    ADMIN_OVERVIEW_CACHE,
    'summary',
    OVERVIEW_CACHE_TTL_MS,
    async () => {
      const [[summary], emails] = await Promise.all([
        User.query(
          `SELECT
           r.reports_open,
           cr.requests_open,
           cr.requests_boosted_open,
           (SELECT COUNT(*)::int FROM "User" WHERE is_active = true) AS users_total,
           (SELECT COUNT(*)::int FROM "PatreonConnection" WHERE patron_status = 'active_patron' AND entitled_amount_cents > 0) AS active_patrons,
           EXISTS (SELECT 1 FROM "Announcement" WHERE active = true) AS announcement_active,
           (SELECT COUNT(*)::int FROM "Feedback" WHERE handled_at IS NULL) AS feedback_open,
           ${ON_HOLD} AS anki_on_hold
         FROM
           (SELECT COUNT(*) FILTER (WHERE status = 'OPEN')::int AS reports_open FROM "Report") r,
           (SELECT
              COUNT(*) FILTER (WHERE status = 'OPEN')::int AS requests_open,
              COUNT(*) FILTER (WHERE status = 'OPEN' AND boost_count > 0)::int AS requests_boosted_open
            FROM "ContentRequest") cr`,
        ),
        countSendsLast24h(),
      ]);

      return {
        reports: { open: Number(summary?.reports_open ?? 0) },
        requests: {
          open: Number(summary?.requests_open ?? 0),
          boostedOpen: Number(summary?.requests_boosted_open ?? 0),
        },
        users: {
          total: Number(summary?.users_total ?? 0),
          activePatrons: Number(summary?.active_patrons ?? 0),
        },
        announcement: { active: Boolean(summary?.announcement_active) },
        emails: { failed: emails.failed, bounced: emails.bounced },
        feedback: { open: Number(summary?.feedback_open ?? 0) },
        anki: { onHold: Boolean(summary?.anki_on_hold) },
      };
    },
  );

  return respond.with200().body(body);
};
