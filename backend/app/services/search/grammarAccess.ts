import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { ApiKeyKind, AuthType, User } from '@app/models';
import { resolveOptionalSessionUserId } from '@app/middleware/authentication';
import { canUseCustomTheme } from '@app/services/themes/customTheme';

/**
 * Who is asking for a grammar combination, as far as its gate cares. Combining two or more grammar points, or ruling
 * one out, is for patrons (the same membership check as custom themes); a signed-in account may also try one
 * combination a day for free.
 *
 * - `viaWeb`: the request came from the site -- a browser session, or the site's own SERVICE key for public corpus
 *   routes. A limited combination is then narrowed rather than refused, so a shared link still shows results. Only
 *   a reader's own API key is refused instead, so an API filter never silently widens.
 * - Behind the SERVICE key the key's owner is not the reader: the reader is the session cookie the site forwards, or
 *   nobody -- never the account the key belongs to.
 */
export interface GrammarAccess {
  patron: boolean;
  userId: number | null;
  viaWeb: boolean;
}

export async function resolveGrammarAccess(req: Request): Promise<GrammarAccess> {
  const viaServiceKey = req.auth?.type === AuthType.API_KEY && req.auth.apiKey?.kind === ApiKeyKind.SERVICE;
  if (viaServiceKey) {
    const userId = await resolveOptionalSessionUserId(req);
    if (!userId) return { patron: false, userId: null, viaWeb: true };
    const user = await User.findOne({ where: { id: userId }, select: { id: true, role: true } });
    return { patron: user ? await canUseCustomTheme(user) : false, userId: user?.id ?? null, viaWeb: true };
  }
  const viaWeb = req.auth?.type !== AuthType.API_KEY;
  const user = req.user;
  if (!user) return { patron: false, userId: null, viaWeb };
  return { patron: await canUseCustomTheme(user), userId: user.id, viaWeb };
}

/** A combination's identity for the trial: the same points, in any order, are the same combination. */
export function grammarComboKey(grammar: readonly string[], grammarExclude: readonly string[]): string {
  return `${[...grammar].sort().join(',')}|${[...grammarExclude].sort().join(',')}`;
}

/**
 * Spend (or reuse) today's free combination: true when `comboKey` is the one today's trial is on -- just claimed, or
 * claimed earlier today -- and false when today's trial went to another combination. One statement, so two
 * concurrent first searches cannot both claim a different combination.
 */
export async function claimGrammarComboTrial(
  ds: DataSource,
  userId: number,
  comboKey: string,
  now: Date = new Date(),
): Promise<boolean> {
  const rows: Array<{ combo_key: string }> = await ds.query(
    `INSERT INTO "GrammarComboTrial" (user_id, usage_date, combo_key)
     VALUES ($1, $2::date, $3)
     ON CONFLICT (user_id, usage_date) DO UPDATE SET combo_key = "GrammarComboTrial".combo_key
     RETURNING combo_key`,
    [userId, now.toISOString().slice(0, 10), comboKey],
  );
  return rows[0]?.combo_key === comboKey;
}
