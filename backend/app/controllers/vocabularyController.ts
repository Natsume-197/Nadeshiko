import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { Tier } from '@app/models';
import { invalidateUserCache } from '@app/middleware/authCacheStore';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { isSmartSearchEnabled } from '@app/services/search/segmentDocument/comprehensionFilter';
import {
  FREE_DAILY_SMART_SEARCH_LIMIT,
  grantSmartSearchTrial,
  resolveSmartSearchAccess,
} from '@app/services/vocabulary/quota';
import {
  getCachedUserVocabulary,
  loadUserEffectiveVocabulary,
  recomputeUserVocabulary,
  replaceSourceVocabulary,
  setFrequencyBootstrap,
  setManualMark,
  setWordSetSubscription,
} from '@app/services/vocabulary/repository';
import { ensureInitialWordSets, INITIAL_WORD_SET_SEEDS, loadWordSetsMap } from '@app/services/vocabulary/wordSets';
import {
  matchAnkiItems,
  parseJitenExportJson,
  parseTextVocabularyLines,
  type AnkiNoteItem,
} from '@app/services/vocabulary/importers';
import {
  NAME_TO_VOCAB_STATE,
  VOCAB_STATE,
  VOCAB_STATE_TO_NAME,
  type VocabStateName,
  type WordSetStateCode,
} from '@app/services/vocabulary/types';

function requireUserId(req: Request, res: Response): number | null {
  const id = req.user?.id;
  if (!id) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return null;
  }
  return id;
}

export async function getVocabularyOverview(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const todayUtc = new Date().toISOString().slice(0, 10);
  const nextMidnight = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1, 0, 0, 0, 0),
  ).toISOString();

  const [userRows, vocabRows, sourceRows, markCountRows, subRows, unmatchedRows, ankiRows, quotaRows, tier] =
    await Promise.all([
      AppDataSource.query(
        `SELECT vocabulary_revision, frequency_bootstrap_rank, smart_search_trial_ends_at, role, tier_id
           FROM "User" WHERE id = $1`,
        [userId],
      ) as Promise<
        Array<{
          vocabulary_revision: number;
          frequency_bootstrap_rank: number | null;
          smart_search_trial_ends_at: Date | null;
          role: string;
          tier_id: string | null;
        }>
      >,
      AppDataSource.query(
        `SELECT known_count, learning_count, ignored_count, revision, updated_at
           FROM "UserVocabulary" WHERE user_id = $1`,
        [userId],
      ) as Promise<
        Array<{
          known_count: number;
          learning_count: number;
          ignored_count: number;
          revision: number;
          updated_at: Date;
        }>
      >,
      AppDataSource.query(
        `SELECT source, array_length(word_ids, 1) AS count, updated_at
           FROM "UserVocabularySource" WHERE user_id = $1`,
        [userId],
      ) as Promise<Array<{ source: string; count: number | null; updated_at: Date }>>,
      AppDataSource.query(`SELECT count(*)::int AS count FROM "UserVocabularyMark" WHERE user_id = $1`, [
        userId,
      ]) as Promise<Array<{ count: number }>>,
      AppDataSource.query(`SELECT set_id, state FROM "UserWordSet" WHERE user_id = $1`, [userId]) as Promise<
        Array<{ set_id: number; state: WordSetStateCode }>
      >,
      AppDataSource.query(
        `SELECT reason, count(*)::int AS count FROM "UserVocabularyUnmatched" WHERE user_id = $1 GROUP BY reason`,
        [userId],
      ) as Promise<Array<{ reason: string; count: number }>>,
      AppDataSource.query(
        `SELECT decks_query, note_type, word_field, reading_field, mature_interval_days, include_suspended, last_refresh_at, last_full_read_at
           FROM "AnkiSyncConfig" WHERE user_id = $1`,
        [userId],
      ),
      AppDataSource.query(`SELECT count FROM "SmartSearchQuotaUsage" WHERE user_id = $1 AND usage_date = $2::date`, [
        userId,
        todayUtc,
      ]) as Promise<Array<{ count: number }>>,
      req.user?.tierId ? Tier.findOne({ where: { id: req.user.tierId } }) : Promise.resolve(null),
    ]);

  const u = userRows[0];
  const v = vocabRows[0];
  const access = resolveSmartSearchAccess(
    { role: u?.role, smartSearchTrialEndsAt: u?.smart_search_trial_ends_at ?? null },
    tier?.features,
  );
  const used = quotaRows[0]?.count ?? 0;

  res.json({
    enabled: isSmartSearchEnabled(),
    revision: u?.vocabulary_revision ?? 0,
    frequencyBootstrapRank: u?.frequency_bootstrap_rank ?? null,
    counts: {
      known: v?.known_count ?? 0,
      learning: v?.learning_count ?? 0,
      ignored: v?.ignored_count ?? 0,
      manualMarks: markCountRows[0]?.count ?? 0,
      activeWordSets: subRows.length,
    },
    sources: sourceRows.map((s) => ({
      source: s.source,
      count: s.count ?? 0,
      updatedAt: s.updated_at,
    })),
    ankiConfig: ankiRows[0] ?? null,
    unmatchedByReason: Object.fromEntries(unmatchedRows.map((r) => [r.reason, r.count])),
    access,
    quota: {
      used,
      remaining: Math.max(0, FREE_DAILY_SMART_SEARCH_LIMIT - used),
      limit: FREE_DAILY_SMART_SEARCH_LIMIT,
      resetAtUtc: nextMidnight,
    },
  });
}

export async function updateFrequencyBootstrap(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const rawRank = req.body?.rank;
  const rank = rawRank === null || rawRank === undefined ? null : Number(rawRank);
  if (rank !== null && (!Number.isFinite(rank) || rank < 0 || rank > 50_000)) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'rank must be null or between 0 and 50000.' });
    return;
  }

  const merged = await setFrequencyBootstrap(AppDataSource, userId, rank);
  res.json({
    frequencyBootstrapRank: rank,
    revision: merged.revision,
    counts: { known: merged.knownCount, learning: merged.learningCount, ignored: merged.ignoredCount },
  });
}

export async function upsertManualMark(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const wordId = Number(req.params.wordId);
  if (!Number.isInteger(wordId) || wordId <= 0) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'Invalid wordId.' });
    return;
  }

  const stateName = req.body?.state as VocabStateName | null | undefined;
  const stateCode = stateName === null || stateName === undefined ? null : NAME_TO_VOCAB_STATE[stateName];
  if (stateName !== null && stateName !== undefined && !stateCode) {
    res
      .status(400)
      .json({ code: 'INVALID_REQUEST', detail: 'state must be known, learning, unknown, ignored, or null.' });
    return;
  }

  const merged = await setManualMark(AppDataSource, userId, wordId, stateCode ?? null);
  res.json({
    wordId,
    state: stateName ?? null,
    revision: merged.revision,
    counts: { known: merged.knownCount, learning: merged.learningCount, ignored: merged.ignoredCount },
  });
}

export async function listWordSets(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  let setsMap = await loadWordSetsMap(AppDataSource);
  if (setsMap.size < INITIAL_WORD_SET_SEEDS.length) {
    await ensureInitialWordSets(AppDataSource);
    setsMap = await loadWordSetsMap(AppDataSource);
  }

  const subs: Array<{ set_id: number; state: WordSetStateCode }> = await AppDataSource.query(
    `SELECT set_id, state FROM "UserWordSet" WHERE user_id = $1`,
    [userId],
  );
  const subBySet = new Map(subs.map((s) => [s.set_id, VOCAB_STATE_TO_NAME[s.state]]));

  res.json({
    wordSets: [...setsMap.values()].map((ws) => ({
      id: ws.id,
      slug: ws.slug,
      name: ws.name,
      description: ws.description,
      wordCount: ws.wordCount,
      subscriptionState: subBySet.get(ws.id) ?? null,
    })),
  });
}

export async function getWordSetWords(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const setId = Number(req.params.setId);
  if (!Number.isInteger(setId) || setId <= 0) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'Invalid setId.' });
    return;
  }

  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 40)));
  const offset = Math.max(0, Number(req.query.offset ?? 0));

  const setsMap = await loadWordSetsMap(AppDataSource);
  const ws = setsMap.get(setId);
  if (!ws) {
    res.status(404).json({ code: 'NOT_FOUND', detail: 'Word set not found.' });
    return;
  }

  const rows: Array<{
    word_id: number;
    headword: string | null;
    reading: string | null;
    gloss: string | null;
    rank: number | null;
    jlpt: number | null;
  }> = await AppDataSource.query(
    `SELECT w.id AS word_id,
            COALESCE(
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = false ORDER BY f.idx LIMIT 1),
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true ORDER BY f.idx LIMIT 1)
            ) AS headword,
            (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = true ORDER BY f.idx LIMIT 1) AS reading,
            (SELECT (s.glosses->0->>'text') FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' ORDER BY s.idx LIMIT 1) AS gloss,
            fr.rank,
            j.level AS jlpt
       FROM dict.word w
       LEFT JOIN dict.frequency fr ON fr.word_id = w.id
       LEFT JOIN dict.jlpt j ON j.word_id = w.id
      WHERE w.id = ANY($1::int[])
      ORDER BY fr.rank ASC NULLS LAST, w.id ASC
      LIMIT $2 OFFSET $3`,
    [ws.wordIds, limit, offset],
  );

  res.json({
    setId: ws.id,
    total: ws.wordCount,
    words: rows.map((r) => ({
      wordId: r.word_id,
      headword: r.headword ?? '',
      reading: r.reading ?? null,
      gloss: r.gloss ?? '',
      rank: r.rank ?? null,
      jlpt: r.jlpt ? `N${r.jlpt}` : null,
    })),
  });
}

export async function updateWordSetSubscription(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const setId = Number(req.params.setId);
  if (!Number.isInteger(setId) || setId <= 0) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'Invalid setId.' });
    return;
  }

  const rawState = req.body?.state as 'known' | 'ignored' | null | undefined;
  let stateCode: WordSetStateCode | null = null;
  if (rawState === 'known') stateCode = VOCAB_STATE.KNOWN;
  else if (rawState === 'ignored') stateCode = VOCAB_STATE.IGNORED;
  else if (rawState !== null && rawState !== undefined) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'state must be known, ignored, or null.' });
    return;
  }

  const merged = await setWordSetSubscription(AppDataSource, userId, setId, stateCode);
  res.json({
    setId,
    state: rawState ?? null,
    revision: merged.revision,
    counts: { known: merged.knownCount, learning: merged.learningCount, ignored: merged.ignoredCount },
  });
}

export async function importJitenVocabulary(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const entries = parseJitenExportJson(req.body);
  if (entries.length === 0) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'No valid Jiten vocabulary entries found in payload.' });
    return;
  }

  const wordIds = entries.map((e) => e.wordId);
  const states = entries.map((e) => e.state);
  const observedAt = entries.map((e) => e.observedAtMs);

  const merged = await replaceSourceVocabulary(AppDataSource, userId, 'jiten', wordIds, states, observedAt);
  res.json({
    source: 'jiten',
    matched: entries.length,
    revision: merged.revision,
    counts: { known: merged.knownCount, learning: merged.learningCount, ignored: merged.ignoredCount },
  });
}

export async function importAnkiChunk(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const items = Array.isArray(req.body?.items) ? (req.body.items as AnkiNoteItem[]) : [];
  if (items.length === 0 || items.length > 50_000) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'items must be a non-empty array (max 50,000).' });
    return;
  }

  const configBody = req.body?.config as
    | {
        decksQuery?: string;
        noteType?: string;
        wordField?: string;
        readingField?: string;
        matureIntervalDays?: number;
        includeSuspended?: boolean;
      }
    | undefined;

  const [lookup, aliasRows] = await Promise.all([
    loadWordAttributionLookup(),
    AppDataSource.query(`SELECT raw, word_id FROM "UserVocabularyAlias" WHERE user_id = $1`, [userId]) as Promise<
      Array<{ raw: string; word_id: number | null }>
    >,
  ]);
  const aliases = new Map<string, number | null>(aliasRows.map((r) => [r.raw, r.word_id]));

  const result = matchAnkiItems(items, lookup, aliases, {
    matureIntervalDays: configBody?.matureIntervalDays ?? 21,
    includeSuspended: configBody?.includeSuspended ?? false,
  });

  // Save unmatched + ambiguous rows (replace previous Anki review queue on full import)
  const replace = req.body?.replace !== false;
  if (replace) {
    await AppDataSource.query(`DELETE FROM "UserVocabularyUnmatched" WHERE user_id = $1 AND source = 'anki'`, [userId]);
  }

  const reviewRows: Array<[number, string, number, string, string, number[] | null]> = [
    ...result.unmatched
      .slice(0, 2000)
      .map((u): [number, string, number, string, string, number[] | null] => [
        userId,
        'anki',
        u.noteId,
        u.raw,
        u.reason,
        null,
      ]),
    ...result.ambiguous
      .slice(0, 2000)
      .map((a): [number, string, number, string, string, number[] | null] => [
        userId,
        'anki',
        a.noteId,
        a.raw,
        'ambiguous',
        a.candidates,
      ]),
  ];

  for (const r of reviewRows) {
    await AppDataSource.query(
      `INSERT INTO "UserVocabularyUnmatched" (user_id, source, note_id, raw, reason, candidates)
       VALUES ($1, $2, $3, $4, $5, $6::int[])`,
      r,
    );
  }

  if (configBody) {
    await AppDataSource.query(
      `INSERT INTO "AnkiSyncConfig" (user_id, decks_query, note_type, word_field, reading_field, mature_interval_days, include_suspended, last_refresh_at, last_full_read_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now(), CASE WHEN $8 THEN now() ELSE NULL END, now())
       ON CONFLICT (user_id) DO UPDATE SET
         decks_query = EXCLUDED.decks_query,
         note_type = EXCLUDED.note_type,
         word_field = EXCLUDED.word_field,
         reading_field = EXCLUDED.reading_field,
         mature_interval_days = EXCLUDED.mature_interval_days,
         include_suspended = EXCLUDED.include_suspended,
         last_refresh_at = now(),
         last_full_read_at = CASE WHEN $8 THEN now() ELSE "AnkiSyncConfig".last_full_read_at END,
         updated_at = now()`,
      [
        userId,
        configBody.decksQuery ?? '',
        configBody.noteType ?? null,
        configBody.wordField ?? null,
        configBody.readingField ?? null,
        configBody.matureIntervalDays ?? 21,
        configBody.includeSuspended ?? false,
        replace,
      ],
    );
  }

  let finalWordIds = result.matched.map((m) => m.wordId);
  let finalStates = result.matched.map((m) => m.state);
  let finalObserved = result.matched.map((m) => m.observedAtMs);

  if (!replace) {
    const existingRows: Array<{ word_ids: number[]; states: number[]; observed_at: string[] }> =
      await AppDataSource.query(
        `SELECT word_ids, states, observed_at FROM "UserVocabularySource" WHERE user_id = $1 AND source = 'anki'`,
        [userId],
      );
    const existing = existingRows[0];
    if (existing?.word_ids?.length) {
      const mergedMap = new Map<number, { state: (typeof finalStates)[number]; observedAt: number }>();
      for (let i = 0; i < existing.word_ids.length; i++) {
        mergedMap.set(existing.word_ids[i]!, {
          state: existing.states[i] as (typeof finalStates)[number],
          observedAt: Number(existing.observed_at[i] ?? 0),
        });
      }
      for (const m of result.matched) {
        mergedMap.set(m.wordId, { state: m.state, observedAt: m.observedAtMs });
      }
      const sorted = [...mergedMap.entries()].sort((a, b) => a[0] - b[0]);
      finalWordIds = sorted.map(([id]) => id);
      finalStates = sorted.map(([, v]) => v.state);
      finalObserved = sorted.map(([, v]) => v.observedAt);
    }
  }

  const merged = await replaceSourceVocabulary(AppDataSource, userId, 'anki', finalWordIds, finalStates, finalObserved);

  res.json({
    source: 'anki',
    matched: result.matched.length,
    ambiguous: result.ambiguous.length,
    unmatched: result.unmatched.length,
    skipped: result.skipped,
    revision: merged.revision,
    counts: { known: merged.knownCount, learning: merged.learningCount, ignored: merged.ignoredCount },
  });
}

export async function listUnmatchedItems(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
  const offset = Math.max(0, Number(req.query.offset ?? 0));
  const reason = typeof req.query.reason === 'string' ? req.query.reason : null;

  const rows: Array<{
    id: number;
    source: string;
    noteId: number | null;
    raw: string;
    reason: string;
    candidates: number[] | null;
    createdAt: string;
  }> = await AppDataSource.query(
    `SELECT id, source, note_id AS "noteId", raw, reason, candidates, created_at AS "createdAt"
       FROM "UserVocabularyUnmatched"
      WHERE user_id = $1 AND ($2::text IS NULL OR reason = $2)
      ORDER BY CASE WHEN reason = 'ambiguous' THEN 0 ELSE 1 END, id ASC
      LIMIT $3 OFFSET $4`,
    [userId, reason, limit, offset],
  );

  const allCandidateIds = [...new Set(rows.flatMap((r) => r.candidates ?? []))];
  const candidateMap = new Map<
    number,
    { wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null }
  >();

  if (allCandidateIds.length > 0) {
    const details: Array<{
      word_id: number;
      headword: string | null;
      reading: string | null;
      gloss: string | null;
      rank: number | null;
    }> = await AppDataSource.query(
      `SELECT w.id AS word_id,
              COALESCE(
                (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = false ORDER BY f.idx LIMIT 1),
                (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true ORDER BY f.idx LIMIT 1)
              ) AS headword,
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = true ORDER BY f.idx LIMIT 1) AS reading,
              (SELECT (s.glosses->0->>'text') FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' ORDER BY s.idx LIMIT 1) AS gloss,
              fr.rank
         FROM dict.word w
         LEFT JOIN dict.frequency fr ON fr.word_id = w.id
        WHERE w.id = ANY($1::int[])`,
      [allCandidateIds],
    );
    for (const d of details) {
      candidateMap.set(d.word_id, {
        wordId: d.word_id,
        headword: d.headword ?? '',
        reading: d.reading ?? null,
        gloss: d.gloss ?? '',
        rank: d.rank ?? null,
      });
    }
  }

  res.json({
    items: rows.map((r) => ({
      ...r,
      candidateDetails: (r.candidates ?? [])
        .map((id) => candidateMap.get(id))
        .filter((d): d is NonNullable<typeof d> => Boolean(d)),
    })),
  });
}

export async function upsertVocabularyAlias(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const raw = typeof req.body?.raw === 'string' ? req.body.raw.trim() : '';
  if (!raw) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'raw string is required.' });
    return;
  }

  const wordId = req.body?.wordId === null || req.body?.wordId === undefined ? null : Number(req.body.wordId);
  if (wordId !== null && (!Number.isInteger(wordId) || wordId <= 0)) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'wordId must be a positive integer or null.' });
    return;
  }

  await AppDataSource.query(
    `INSERT INTO "UserVocabularyAlias" (user_id, raw, word_id, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id, raw) DO UPDATE SET word_id = EXCLUDED.word_id, updated_at = now()`,
    [userId, raw, wordId],
  );
  await AppDataSource.query(`DELETE FROM "UserVocabularyUnmatched" WHERE user_id = $1 AND raw = $2`, [userId, raw]);

  if (wordId !== null) {
    const merged = await setManualMark(AppDataSource, userId, wordId, VOCAB_STATE.KNOWN);
    res.json({ raw, wordId, revision: merged.revision });
    return;
  }

  const merged = await recomputeUserVocabulary(AppDataSource, userId);
  res.json({ raw, wordId: null, revision: merged.revision });
}

export async function resetUserVocabulary(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  await Promise.all([
    AppDataSource.query(`DELETE FROM "UserVocabularyMark" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`DELETE FROM "UserVocabularySource" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`DELETE FROM "UserWordSet" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`DELETE FROM "UserVocabularyUnmatched" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`DELETE FROM "UserVocabularyAlias" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`DELETE FROM "AnkiSyncConfig" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`UPDATE "User" SET frequency_bootstrap_rank = NULL WHERE id = $1`, [userId]),
  ]);

  const merged = await recomputeUserVocabulary(AppDataSource, userId);
  res.json({
    reset: true,
    revision: merged.revision,
    counts: { known: 0, learning: 0, ignored: 0 },
  });
}

export async function searchUserVocabulary(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) {
    res.json({ words: [] });
    return;
  }

  const vocab = await getCachedUserVocabulary(AppDataSource, userId, req.user?.vocabularyRevision ?? 0);
  const rows: Array<{
    word_id: number;
    headword: string | null;
    reading: string | null;
    gloss: string | null;
    rank: number | null;
  }> = await AppDataSource.query(
    `SELECT DISTINCT w.id AS word_id,
            COALESCE(
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = false ORDER BY f.idx LIMIT 1),
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true ORDER BY f.idx LIMIT 1)
            ) AS headword,
            (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = true ORDER BY f.idx LIMIT 1) AS reading,
            (SELECT (s.glosses->0->>'text') FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' ORDER BY s.idx LIMIT 1) AS gloss,
            fr.rank
       FROM dict.lookup l
       JOIN dict.word w ON w.id = l.word_id
       LEFT JOIN dict.frequency fr ON fr.word_id = w.id
      WHERE w.source = 'jmdict' AND w.active = true AND l.key = $1
      ORDER BY fr.rank ASC NULLS LAST, w.id ASC
      LIMIT 15`,
    [q],
  );

  res.json({
    words: rows.map((r) => ({
      wordId: r.word_id,
      headword: r.headword ?? '',
      reading: r.reading ?? null,
      gloss: r.gloss ?? '',
      rank: r.rank ?? null,
      state: vocab.knownSet.has(r.word_id) ? 'known' : vocab.ignoredSet.has(r.word_id) ? 'ignored' : 'unknown',
    })),
  });
}

export async function activateSmartSearchTrial(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const endsAt = await grantSmartSearchTrial(AppDataSource, userId);
  if (!endsAt) {
    res.status(409).json({ code: 'TRIAL_ALREADY_USED', detail: 'Your account has already used its 7-day trial.' });
    return;
  }

  invalidateUserCache(userId);
  res.json({ trialActive: true, trialEndsAt: endsAt.toISOString() });
}

export async function listUserVocabularyWords(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const stateParam = typeof req.query.state === 'string' ? req.query.state : 'known';
  const sourceParam = typeof req.query.source === 'string' && req.query.source !== 'all' ? req.query.source : null;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 40)));
  const offset = Math.max(0, Number(req.query.offset ?? 0));

  const targetStateCode =
    stateParam === 'all' ? null : NAME_TO_VOCAB_STATE[stateParam as VocabStateName] ?? VOCAB_STATE.KNOWN;

  const effective = await loadUserEffectiveVocabulary(AppDataSource, userId);
  const matchingIds: number[] = [];
  for (const [wordId, entry] of effective.entries()) {
    if (entry.state === VOCAB_STATE.UNKNOWN) continue;
    if (targetStateCode !== null && entry.state !== targetStateCode) continue;
    if (sourceParam && entry.source !== sourceParam) continue;
    matchingIds.push(wordId);
  }

  if (matchingIds.length === 0) {
    res.json({ total: 0, words: [] });
    return;
  }

  const rows: Array<{
    word_id: number;
    headword: string | null;
    reading: string | null;
    gloss: string | null;
    rank: number | null;
    jlpt: number | null;
  }> = await AppDataSource.query(
    `SELECT w.id AS word_id,
            COALESCE(
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = false ORDER BY f.idx LIMIT 1),
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true ORDER BY f.idx LIMIT 1)
            ) AS headword,
            (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = true ORDER BY f.idx LIMIT 1) AS reading,
            (SELECT (s.glosses->0->>'text') FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' ORDER BY s.idx LIMIT 1) AS gloss,
            fr.rank,
            j.level AS jlpt
       FROM dict.word w
       LEFT JOIN dict.frequency fr ON fr.word_id = w.id
       LEFT JOIN dict.jlpt j ON j.word_id = w.id
      WHERE w.id = ANY($1::int[])
      ORDER BY fr.rank ASC NULLS LAST, w.id ASC
      LIMIT $2 OFFSET $3`,
    [matchingIds, limit, offset],
  );

  res.json({
    total: matchingIds.length,
    words: rows.map((r) => {
      const entry = effective.get(r.word_id);
      return {
        wordId: r.word_id,
        headword: r.headword ?? '',
        reading: r.reading ?? null,
        gloss: r.gloss ?? '',
        rank: r.rank ?? null,
        jlpt: r.jlpt ? `N${r.jlpt}` : null,
        state: entry ? VOCAB_STATE_TO_NAME[entry.state] : 'unknown',
        source: entry?.source ?? 'manual',
      };
    }),
  });
}

export async function exportUserVocabulary(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const format = req.query.format === 'txt' ? 'txt' : 'json';
  const stateParam = typeof req.query.state === 'string' ? req.query.state : 'all';
  const targetStateCode =
    stateParam === 'all' ? null : NAME_TO_VOCAB_STATE[stateParam as VocabStateName] ?? null;

  const effective = await loadUserEffectiveVocabulary(AppDataSource, userId);
  const selected: Array<{ wordId: number; state: VocabStateName; source: string }> = [];
  for (const [wordId, entry] of effective.entries()) {
    if (entry.state === VOCAB_STATE.UNKNOWN) continue;
    if (targetStateCode !== null && entry.state !== targetStateCode) continue;
    selected.push({
      wordId,
      state: VOCAB_STATE_TO_NAME[entry.state],
      source: entry.source,
    });
  }
  selected.sort((a, b) => a.wordId - b.wordId);

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="nadeshiko-vocabulary-${stateParam}.json"`);
    res.json({
      version: 1,
      exportedAt: new Date().toISOString(),
      words: selected.map((w) => ({
        wordId: w.wordId,
        state: w.state,
        source: w.source,
      })),
    });
    return;
  }

  const wordIds = selected.map((s) => s.wordId);
  let lines: string[] = [];
  if (wordIds.length > 0) {
    const rows: Array<{ headword: string | null }> = await AppDataSource.query(
      `SELECT COALESCE(
                (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = false ORDER BY f.idx LIMIT 1),
                (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true ORDER BY f.idx LIMIT 1)
              ) AS headword
         FROM dict.word w
         LEFT JOIN dict.frequency fr ON fr.word_id = w.id
        WHERE w.id = ANY($1::int[])
        ORDER BY fr.rank ASC NULLS LAST, w.id ASC`,
      [wordIds],
    );
    lines = rows.map((r) => r.headword ?? '').filter(Boolean);
  }

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nadeshiko-vocabulary-${stateParam}.txt"`);
  res.send(lines.join('\n'));
}

export async function importTextVocabulary(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  if (!text.trim()) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'text is required.' });
    return;
  }

  const rawState = req.body?.state;
  const targetState: 'known' | 'learning' | 'ignored' =
    rawState === 'learning' || rawState === 'ignored' ? rawState : 'known';
  const replace = req.body?.replace === true;

  const items = parseTextVocabularyLines(text, targetState);
  if (items.length === 0) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'No words found in text.' });
    return;
  }

  const [lookup, aliasRows] = await Promise.all([
    loadWordAttributionLookup(),
    AppDataSource.query(`SELECT raw, word_id FROM "UserVocabularyAlias" WHERE user_id = $1`, [userId]) as Promise<
      Array<{ raw: string; word_id: number | null }>
    >,
  ]);
  const aliases = new Map<string, number | null>(aliasRows.map((r) => [r.raw, r.word_id]));

  const result = matchAnkiItems(items, lookup, aliases, {
    matureIntervalDays: targetState === 'learning' ? 21 : 1,
    includeSuspended: false,
  });

  const targetCode = NAME_TO_VOCAB_STATE[targetState];
  const finalMap = new Map<number, { state: (typeof result.matched)[number]['state']; observedAt: number }>();

  if (!replace) {
    const existingRows: Array<{ word_ids: number[]; states: number[]; observed_at: string[] }> =
      await AppDataSource.query(
        `SELECT word_ids, states, observed_at FROM "UserVocabularySource" WHERE user_id = $1 AND source = 'text'`,
        [userId],
      );
    const existing = existingRows[0];
    if (existing?.word_ids?.length) {
      for (let i = 0; i < existing.word_ids.length; i++) {
        finalMap.set(existing.word_ids[i]!, {
          state: existing.states[i] as (typeof result.matched)[number]['state'],
          observedAt: Number(existing.observed_at[i] ?? 0),
        });
      }
    }
  }

  for (const m of result.matched) {
    finalMap.set(m.wordId, { state: targetCode, observedAt: m.observedAtMs });
  }

  const sorted = [...finalMap.entries()].sort((a, b) => a[0] - b[0]);
  const merged = await replaceSourceVocabulary(
    AppDataSource,
    userId,
    'text',
    sorted.map(([id]) => id),
    sorted.map(([, v]) => v.state),
    sorted.map(([, v]) => v.observedAt),
  );

  res.json({
    source: 'text',
    matched: result.matched.length,
    ambiguous: result.ambiguous.length,
    unmatched: result.unmatched.length,
    revision: merged.revision,
    counts: { known: merged.knownCount, learning: merged.learningCount, ignored: merged.ignoredCount },
  });
}
