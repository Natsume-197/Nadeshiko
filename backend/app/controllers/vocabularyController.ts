import type { Request, Response } from 'express';
import { VOCABULARY_LOOKUP_MAX_IDS, VOCABULARY_LOOKUP_MAX_RANK } from '@brigadasos/nadeshiko-shared/vocabularyLookup';
import { readBoundedInt, readPositiveInt } from '@app/controllers/readRequestInt';
import { AppDataSource } from '@config/database';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { wordPlaces } from '@app/services/study/places';
import { wordsOfLists } from '@app/services/study/sources';
import { spokenWord } from '@app/services/study/spokenWords';
import {
  deletedDeckKnownWords,
  forgetAllDeletedDecksKnown,
  forgetDeletedDeckKnown,
  leechesOf,
  syncStudyVocabulary,
} from '@app/services/study/vocabulary';
import {
  DERIVATION_GROUP_KEYS,
  DERIVATION_GROUPS,
  effectiveDerivationGroups,
} from '@app/services/dictionary/derivations';
import { headwordSql, writtenSql } from '@app/services/dictionary/vocabulary';
import {
  checkSmartSearchQuota,
  isComprehensionLevelAllowed,
  resolveUserSmartSearchAccess,
} from '@app/services/vocabulary/quota';
import {
  clearManualMarks,
  deleteSourceVocabulary,
  getCachedUserVocabulary,
  loadUserDetailedVocabulary,
  loadUserEffectiveVocabulary,
  recomputeUserVocabulary,
  replaceSourceVocabulary,
  setFrequencyBootstrap,
  setStartLevel,
  setDerivationGroups,
  setManualMark,
  setManualMarksBulk,
  setWordSetSubscription,
} from '@app/services/vocabulary/repository';
import { HAS_CARDS, type EffectiveEntry } from '@app/services/vocabulary/merge';
import { wordsOfSentences } from '@app/services/vocabulary/sentenceWords';
import { loadCurrentWordSets, loadWordSetsMap } from '@app/services/vocabulary/wordSets';
import {
  buildWaniKaniImportItems,
  mapJpdbCardState,
  matchAnkiItems,
  MAX_IMPORT_WORDS,
  parseJitenExportJson,
  parseJpdbReviewsJson,
  parseTextVocabularyLines,
  type AnkiNoteItem,
  type WaniKaniAssignmentInput,
  type WaniKaniSubjectInput,
} from '@app/services/vocabulary/importers';
import {
  applyAnkiImport,
  AnkiImportError,
  getAnkiImportStatus,
  MAX_ANKI_CHUNK_ITEMS,
  MAX_ANKI_CHUNKS,
  sanitizeAnkiConfig,
  sanitizeAnkiItems,
  stageAnkiChunk,
} from '@app/services/vocabulary/ankiImport';
import {
  isKnownState,
  NAME_TO_VOCAB_STATE,
  unifiedStateOf,
  VOCAB_STATE,
  VOCAB_STATE_TO_NAME,
  type MergedVocabularyProfile,
  type UnifiedVocabState,
  type VocabSourceName,
  type VocabStateCode,
  type VocabStateName,
  type WordSetStateCode,
} from '@app/services/vocabulary/types';
import { isStartAnswer } from '@brigadasos/nadeshiko-shared/startLevels';
import type { WordPlace } from '@brigadasos/nadeshiko-shared/studyApi';

function vocabCounts(merged: MergedVocabularyProfile) {
  return {
    known: merged.knownCount,
    mature: merged.matureCount,
    mastered: merged.masteredCount,
    young: merged.youngCount,
    learning: merged.learningCount,
    new: merged.newCount,
    suspended: merged.suspendedCount,
    ignored: merged.ignoredCount,
  };
}

function manualMarkCode(stateName: VocabStateName | null | undefined): VocabStateCode | null {
  if (stateName === null || stateName === undefined) return null;
  if (stateName === 'mastered') return VOCAB_STATE.KNOWN;
  return NAME_TO_VOCAB_STATE[stateName] ?? null;
}

function requireUserId(req: Request, res: Response): number | null {
  const id = req.user?.id;
  if (!id) {
    res.status(401).json({ code: 'UNAUTHORIZED', detail: 'Sign in required.' });
    return null;
  }
  return id;
}

/** "The most common words" for `commonWords` in the overview: the top of our corpus frequency list. */
const COMMON_WORDS_RANK = 1_000;

export async function getVocabularyOverview(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId || !req.user) return;

  const reader = req.user;
  const [
    ownLeeches,
    deletedDecks,
    userRows,
    vocabRows,
    sourceRows,
    markCountRows,
    subRows,
    unmatchedRows,
    ankiRows,
    access,
  ] = await Promise.all([
    leechesOf(AppDataSource, userId),
    deletedDeckKnownWords(AppDataSource, userId),
    AppDataSource.query(
      `SELECT vocabulary_revision, frequency_bootstrap_rank, derivation_groups
           FROM "User" WHERE id = $1`,
      [userId],
    ) as Promise<
      Array<{
        vocabulary_revision: number;
        frequency_bootstrap_rank: number | null;
        derivation_groups: string[] | null;
      }>
    >,
    AppDataSource.query(
      `SELECT known_count, mature_count, mastered_count, young_count, learning_count, new_count, suspended_count,
                ignored_count, covered_ids IS NULL AS needs_recompute, revision, updated_at
           FROM "UserVocabulary" WHERE user_id = $1`,
      [userId],
    ) as Promise<
      Array<{
        known_count: number;
        mature_count?: number;
        mastered_count?: number;
        young_count?: number;
        learning_count: number;
        new_count?: number;
        suspended_count?: number;
        ignored_count: number;
        needs_recompute?: boolean;
        revision: number;
        updated_at: Date;
      }>
    >,
    AppDataSource.query(
      `SELECT source, array_length(word_ids, 1) AS count, updated_at,
                ARRAY(SELECT w.id FROM unnest(word_ids, is_leech) AS w(id, leech)
                       WHERE w.leech AND source <> 'nadeshiko') AS leeches
           FROM "UserVocabularySource" WHERE user_id = $1`,
      [userId],
    ) as Promise<Array<{ source: string; count: number | null; updated_at: Date; leeches?: number[] }>>,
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
    resolveUserSmartSearchAccess(reader),
  ]);

  const u = userRows[0];
  let v = vocabRows[0];
  let revision = u?.vocabulary_revision ?? 0;
  if (v?.needs_recompute) {
    const merged =
      (await syncStudyVocabulary(AppDataSource, userId)) ?? (await recomputeUserVocabulary(AppDataSource, userId));
    revision = merged.revision;
    v = {
      ...v,
      known_count: merged.knownCount,
      mature_count: merged.matureCount,
      mastered_count: merged.masteredCount,
      young_count: merged.youngCount,
      learning_count: merged.learningCount,
      new_count: merged.newCount,
      suspended_count: merged.suspendedCount,
      ignored_count: merged.ignoredCount,
      needs_recompute: false,
      revision: merged.revision,
    };
  }
  // How many of the most common words the profile knows, while no frequency level fills them in: an Anki import
  // usually leaves out the words learned before Anki, and each of them makes every sentence it is in a word harder.
  const commonRows: Array<{ known: number; total: number }> =
    u && u.frequency_bootstrap_rank === null && v
      ? await AppDataSource.query(
          `SELECT count(*) FILTER (WHERE f.word_id = ANY(v.known_ids))::int AS known, count(*)::int AS total
             FROM dict.frequency f
             JOIN dict.word w ON w.id = f.word_id AND w.source = 'jmdict' AND w.active
             JOIN "UserVocabulary" v ON v.user_id = $1
            WHERE f.rank <= $2`,
          [userId, COMMON_WORDS_RANK],
        )
      : [];
  // Unlimited readers (active membership, assigned tier, or admin) have no daily counter.
  // The hash is not a search, so it never spends a sample.
  const quota = isComprehensionLevelAllowed(access, 0)
    ? null
    : await checkSmartSearchQuota(AppDataSource, userId, 'overview');

  res.json({
    enabled: true,
    revision,
    frequencyBootstrapRank: u?.frequency_bootstrap_rank ?? null,
    commonWords: commonRows[0] ?? null,
    derivationGroups: derivationGroupsPayload(u?.derivation_groups ?? null),
    counts: {
      known: v?.known_count ?? 0,
      mature: v?.mature_count ?? 0,
      mastered: v?.mastered_count ?? 0,
      young: v?.young_count ?? 0,
      learning: v?.learning_count ?? 0,
      new: v?.new_count ?? 0,
      suspended: v?.suspended_count ?? 0,
      ignored: v?.ignored_count ?? 0,
      leeches: new Set([...ownLeeches.keys(), ...sourceRows.flatMap((s) => s.leeches ?? [])]).size,
      manualMarks: markCountRows[0]?.count ?? 0,
      activeWordSets: subRows.length,
    },
    sources: sourceRows.map((s) => ({
      source: s.source,
      count: s.count ?? 0,
      updatedAt: s.updated_at,
    })),
    deletedDecks,
    ankiConfig: ankiRows[0] ?? null,
    unmatchedByReason: Object.fromEntries(unmatchedRows.map((r) => [r.reason, r.count])),
    access,
    quota,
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
    counts: vocabCounts(merged),
  });
}

/** How much Japanese they know, as the welcome, a first deck and the vocabulary page ask it. */
export async function updateStartLevel(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const level: unknown = req.body?.level;
  if (!isStartAnswer(level)) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'level must be zero, n5, n4, n3 or n2.' });
    return;
  }

  const merged = await setStartLevel(AppDataSource, userId, level);
  res.json({ revision: merged.revision, counts: vocabCounts(merged) });
}

function derivationGroupsPayload(saved: readonly string[] | null) {
  const enabled = new Set<string>(effectiveDerivationGroups(saved));
  return DERIVATION_GROUPS.map((group) => ({
    key: group.key,
    base: group.base,
    derived: group.derived,
    byDefault: group.byDefault,
    enabled: enabled.has(group.key),
  }));
}

/** Which derivation families count as known through their base (お約束 through 約束). */
export async function updateDerivationGroups(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const raw: unknown = req.body?.groups;
  if (
    !Array.isArray(raw) ||
    raw.length > DERIVATION_GROUP_KEYS.size ||
    !raw.every((key) => typeof key === 'string' && DERIVATION_GROUP_KEYS.has(key))
  ) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'groups must be a list of derivation group keys.' });
    return;
  }

  const groups = effectiveDerivationGroups(raw as string[]);
  const merged = await setDerivationGroups(AppDataSource, userId, groups);
  res.json({
    derivationGroups: derivationGroupsPayload(groups),
    revision: merged.revision,
    counts: vocabCounts(merged),
  });
}

export async function upsertManualMark(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const wordId = readPositiveInt(req.params.wordId);
  if (wordId === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'Invalid wordId.' });
    return;
  }

  const stateName = req.body?.state as VocabStateName | null | undefined;
  const stateCode = manualMarkCode(stateName);
  if (stateName !== null && stateName !== undefined && !stateCode) {
    res.status(400).json({
      code: 'INVALID_REQUEST',
      detail: 'state must be known, mastered, learning, new, unknown, ignored, or null.',
    });
    return;
  }

  // Mining a word asks for `new` only where the reader has no state yet: a word already learning, known (also
  // through its base word) or ignored is left as it is, so exporting a card never downgrades it.
  if (req.body?.onlyIfUnknown === true && stateCode) {
    const [effective, vocab] = await Promise.all([
      loadUserEffectiveVocabulary(AppDataSource, userId),
      getCachedUserVocabulary(AppDataSource, userId, req.user?.vocabularyRevision ?? 0),
    ]);
    const entry = effective.get(wordId);
    const current: UnifiedVocabState | null =
      entry && entry.state !== VOCAB_STATE.UNKNOWN
        ? unifiedStateOf(entry.state, entry.source)
        : vocab.coveredIds.includes(wordId)
          ? 'covered'
          : null;
    if (current) {
      res.json({ wordId, state: current, applied: false, revision: vocab.revision });
      return;
    }
  }

  const merged = await setManualMark(AppDataSource, userId, wordId, stateCode ?? null);
  res.json({
    wordId,
    state: stateName ?? null,
    applied: true,
    revision: merged.revision,
    counts: vocabCounts(merged),
  });
}

export async function bulkUpsertManualMarks(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const rawIds = Array.isArray(req.body?.wordIds) ? req.body.wordIds : [];
  const wordIds = rawIds.map(Number).filter((id: number) => Number.isInteger(id) && id > 0);
  if (wordIds.length === 0 || wordIds.length > 500) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'wordIds must be a non-empty array (max 500).' });
    return;
  }

  const stateName = req.body?.state as VocabStateName | null | undefined;
  const stateCode = manualMarkCode(stateName);
  if (stateName !== null && stateName !== undefined && !stateCode) {
    res.status(400).json({
      code: 'INVALID_REQUEST',
      detail: 'state must be known, mastered, learning, new, unknown, ignored, or null.',
    });
    return;
  }

  const merged = await setManualMarksBulk(AppDataSource, userId, wordIds, stateCode ?? null);
  res.json({
    updated: wordIds.length,
    state: stateName ?? null,
    revision: merged.revision,
    counts: vocabCounts(merged),
  });
}

/** Of a list, how much their decks teach for it to be one that they are learning. */
const LEARNING_SHARE = 0.1;

export async function listWordSets(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const setsMap = await loadCurrentWordSets(AppDataSource);

  const subs: Array<{ set_id: number; state: WordSetStateCode }> = await AppDataSource.query(
    `SELECT set_id, state FROM "UserWordSet" WHERE user_id = $1`,
    [userId],
  );
  const subBySet = new Map(subs.map((s) => [s.set_id, VOCAB_STATE_TO_NAME[s.state]]));
  const taught = await wordsOfLists(AppDataSource, userId);
  const isLearning = (wordIds: readonly number[]) =>
    wordIds.filter((id) => taught.has(id)).length > wordIds.length * LEARNING_SHARE;

  res.json({
    wordSets: [...setsMap.values()].map((ws) => ({
      id: ws.id,
      slug: ws.slug,
      name: ws.name,
      description: ws.description,
      wordCount: ws.wordCount,
      subscriptionState: subBySet.get(ws.id) ?? null,
      learning: isLearning(ws.wordIds),
    })),
  });
}

export async function getWordSetWords(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const setId = readPositiveInt(req.params.setId);
  if (setId === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'Invalid setId.' });
    return;
  }

  const limit = readBoundedInt(req.query.limit, { min: 1, max: 100, fallback: 25 });
  const offset = readBoundedInt(req.query.offset, { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 });
  if (limit === null || offset === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'limit and offset must be integers.' });
    return;
  }
  const qParam = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const escapedQ = qParam ? `%${qParam.replace(/[\\%_]/g, '\\$&')}%` : null;

  const [setsMap, effective] = await Promise.all([
    loadWordSetsMap(AppDataSource),
    loadUserEffectiveVocabulary(AppDataSource, userId),
  ]);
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
    total_count: number;
  }> = await AppDataSource.query(
    `WITH resolved AS (
       SELECT w.id AS word_id,
              ${headwordSql('w.id')} AS headword,
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = true ORDER BY f.idx LIMIT 1) AS reading,
              (SELECT (s.glosses->0->>'text') FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' ORDER BY s.idx LIMIT 1) AS gloss,
              fr.rank,
              j.level AS jlpt
         FROM dict.word w
         LEFT JOIN dict.frequency fr ON fr.word_id = w.id
         LEFT JOIN dict.jlpt j ON j.word_id = w.id
        WHERE w.id = ANY($1::int[])
     ),
     filtered AS (
       SELECT *
         FROM resolved
        WHERE ($4::text IS NULL
               OR EXISTS (SELECT 1 FROM dict.form f
                           WHERE f.word_id = resolved.word_id AND f.active AND f.text ILIKE $4 ESCAPE '\\')
               OR COALESCE(gloss, '') ILIKE $4 ESCAPE '\\')
     )
     SELECT *, COUNT(*) OVER()::int AS total_count
       FROM filtered
      ORDER BY rank ASC NULLS LAST, word_id ASC
      LIMIT $2 OFFSET $3`,
    [ws.wordIds, limit, offset, escapedQ],
  );

  const total = rows[0]?.total_count ?? 0;

  res.json({
    setId: ws.id,
    total,
    words: rows.map((r) => {
      const entry = effective.get(r.word_id);
      return {
        wordId: r.word_id,
        headword: r.headword ?? '',
        reading: r.reading ?? null,
        gloss: r.gloss ?? '',
        rank: r.rank ?? null,
        jlpt: r.jlpt ? `N${r.jlpt}` : null,
        state: entry ? unifiedStateOf(entry.state, entry.source) : 'unknown',
      };
    }),
  });
}

export async function updateWordSetSubscription(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const setId = readPositiveInt(req.params.setId);
  if (setId === null) {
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
    counts: vocabCounts(merged),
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
    counts: vocabCounts(merged),
  });
}

/**
 * AnkiConnect upload.
 *
 * With `chunkTotal` (current browsers): stage one chunk and answer 202 at once with the import's status; the chunk
 * that completes the set queues the background job (`ankiImport.ts`). Poll `GET /v1/user/vocabulary/import/anki/:id`.
 *
 * Without it (browsers loaded before this change): apply this one request synchronously, as before, but in one
 * transaction.
 */
export async function importAnkiChunk(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const items = sanitizeAnkiItems(req.body?.items);
  const config = sanitizeAnkiConfig(req.body?.config);
  const replace = req.body?.replace !== false;
  const rawChunkTotal = req.body?.chunkTotal;

  if (rawChunkTotal === undefined || rawChunkTotal === null) {
    if (!items || items.length === 0 || items.length > MAX_IMPORT_WORDS) {
      res.status(400).json({ code: 'INVALID_REQUEST', detail: 'items must be a non-empty array (max 50,000).' });
      return;
    }
    const { result, merged } = await applyAnkiImport(AppDataSource, userId, items, { replace, config });
    res.json({
      source: 'anki',
      matched: result.matched.length,
      ambiguous: result.ambiguous.length,
      unmatched: result.unmatched.length,
      skipped: result.skipped,
      revision: merged.revision,
      counts: vocabCounts(merged),
    });
    return;
  }

  if (!items || items.length === 0 || items.length > MAX_ANKI_CHUNK_ITEMS) {
    res.status(400).json({
      code: 'INVALID_REQUEST',
      detail: `items must be a non-empty array (max ${MAX_ANKI_CHUNK_ITEMS} per chunk).`,
    });
    return;
  }
  const rawImportId = req.body?.importId;
  const importId = rawImportId === undefined || rawImportId === null ? undefined : readPositiveInt(rawImportId);
  if (importId === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'importId must be a positive integer.' });
    return;
  }
  const rawTotalItems = req.body?.totalItems;
  const totalItems = rawTotalItems === undefined || rawTotalItems === null ? undefined : readPositiveInt(rawTotalItems);
  if (totalItems === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'totalItems must be a positive integer.' });
    return;
  }

  // Out-of-range values clamp to one past the edge, which `stageAnkiChunk` rejects with a 400.
  const chunkTotal = readBoundedInt(rawChunkTotal, { min: 0, max: MAX_ANKI_CHUNKS + 1, fallback: 0 });
  const chunkIndex = readBoundedInt(req.body?.chunkIndex, { min: -1, max: MAX_ANKI_CHUNKS, fallback: 0 });
  if (chunkTotal === null || chunkIndex === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'chunkIndex and chunkTotal must be integers.' });
    return;
  }

  try {
    const status = await stageAnkiChunk(AppDataSource, userId, {
      importId,
      totalItems,
      chunkIndex,
      chunkTotal,
      items,
      config,
      replace,
    });
    res.status(202).json(status);
  } catch (error) {
    if (error instanceof AnkiImportError) {
      res.status(error.status).json({ code: error.code, detail: error.message });
      return;
    }
    throw error;
  }
}

/** Status of a background Anki import, for the browser to poll after the last chunk. */
export async function getAnkiImport(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const importId = readPositiveInt(req.params.importId);
  if (importId === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'Invalid importId.' });
    return;
  }
  const status = await getAnkiImportStatus(AppDataSource, userId, importId);
  if (!status) {
    res.status(404).json({ code: 'NOT_FOUND', detail: 'Import not found.' });
    return;
  }
  res.json(status);
}

export async function listUnmatchedItems(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const limit = readBoundedInt(req.query.limit, { min: 1, max: 200, fallback: 50 });
  const offset = readBoundedInt(req.query.offset, { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 });
  if (limit === null || offset === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'limit and offset must be integers.' });
    return;
  }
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
              ${writtenSql('w.id')} AS headword,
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

  const rawWordId = req.body?.wordId;
  const wordId = rawWordId === null || rawWordId === undefined ? null : readPositiveInt(rawWordId);
  if (rawWordId !== null && rawWordId !== undefined && wordId === null) {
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
    clearManualMarks(AppDataSource, userId),
    // Active study cards stay; deleted decks that kept learned words are forgotten so Reset all clears them too.
    forgetAllDeletedDecksKnown(AppDataSource, userId),
    AppDataSource.query(`DELETE FROM "UserVocabularySource" WHERE user_id = $1 AND source <> 'nadeshiko'`, [userId]),
    AppDataSource.query(`DELETE FROM "UserWordSet" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`DELETE FROM "UserVocabularyUnmatched" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`DELETE FROM "UserVocabularyAlias" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`DELETE FROM "AnkiSyncConfig" WHERE user_id = $1`, [userId]),
    AppDataSource.query(`UPDATE "User" SET frequency_bootstrap_rank = NULL WHERE id = $1`, [userId]),
  ]);

  const merged =
    (await syncStudyVocabulary(AppDataSource, userId)) ?? (await recomputeUserVocabulary(AppDataSource, userId));
  await AppDataSource.query(`DELETE FROM "KanjiStudy" WHERE user_id=$1`, [userId]);
  await AppDataSource.query(`DELETE FROM "StudioDaily" WHERE user_id=$1 AND (profile='' OR kind='kanji')`, [userId]);
  res.json({
    reset: true,
    revision: merged.revision,
    counts: { known: merged.knownCount, learning: merged.learningCount, ignored: merged.ignoredCount },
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
            ${writtenSql('w.id')} AS headword,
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

/** At most this many ids per `GET /v1/user/vocabulary/states`. */
const MAX_STATE_IDS = 50;

/** A word with a card in some app, reviewed or not. */
const isStudied = (state: VocabStateCode) =>
  state === VOCAB_STATE.YOUNG || state === VOCAB_STATE.LEARNING || state === VOCAB_STATE.NEW;

const UNIFIED_FILTER_STATES = new Set<string>([
  'mature',
  'mastered',
  'young',
  'learning',
  'new',
  'suspended',
  'ignored',
]);

/** Which words a list has: one of the 7 unified states, `known` (`mature` + `mastered`), `studying`, or all. */
function statesWanted(name: string): (entry: Pick<EffectiveEntry, 'state' | 'source'>) => boolean {
  if (name === 'known') return ({ state }) => isKnownState(state);
  if (name === 'studying') return ({ state }) => isStudied(state);
  if (UNIFIED_FILTER_STATES.has(name)) return ({ state, source }) => unifiedStateOf(state, source) === name;
  return () => true;
}

/** In which app the reader studies a word that has no card here, if anywhere. A word is marked as new when they send it
 * to their Anki. */
function studiedApart(entry: EffectiveEntry | undefined): { app?: VocabSourceName } {
  if (!entry || !isStudied(entry.state)) return {};
  if (entry.source === 'manual') return entry.state === VOCAB_STATE.NEW ? { app: 'anki' } : {};
  return HAS_CARDS.has(entry.source) ? { app: entry.source } : {};
}

/**
 * The reader's unified state for a few words, for the word card and the definition box: `mature`, `mastered`, `young`,
 * `learning`, `new`, `suspended`, `ignored`, or `covered` (known through a base word, see derivations.ts), else
 * `unknown`. `manual` says a manual mark decides it, so clearing the mark can change the state. The rest is where they
 * study it: here (`WordPlace`), or in another app.
 */
export async function getVocabularyWordStates(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;
  const raw = typeof req.query.ids === 'string' ? req.query.ids.split(',') : [];
  const ids = [...new Set(raw.map((x) => Number(x)))];
  const isId = (id: number) => Number.isInteger(id) && id > 0 && id <= 2_147_483_647;
  if (ids.length === 0 || ids.length > MAX_STATE_IDS || !ids.every(isId)) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: `ids must be 1 to ${MAX_STATE_IDS} word ids.` });
    return;
  }

  const [effective, vocab, places] = await Promise.all([
    loadUserEffectiveVocabulary(AppDataSource, userId),
    getCachedUserVocabulary(AppDataSource, userId, req.user?.vocabularyRevision ?? 0),
    wordPlaces(AppDataSource, userId, ids.map(spokenWord)),
  ]);
  const covered = new Set(vocab.coveredIds);
  const states: Record<number, WordPlace & { state: UnifiedVocabState; manual: boolean; app?: VocabSourceName }> = {};
  for (const id of ids) {
    const entry = effective.get(id);
    const state: UnifiedVocabState =
      entry && entry.state !== VOCAB_STATE.UNKNOWN
        ? unifiedStateOf(entry.state, entry.source)
        : covered.has(id)
          ? 'covered'
          : 'unknown';
    states[id] = {
      state,
      manual: entry?.source === 'manual',
      ...studiedApart(entry),
      ...places.get(spokenWord(id)),
    };
  }
  res.json({ states });
}

const MAX_WORD_ID = 2_147_483_647;

/**
 * Which of these words the reader knows (covered ones included, as in coverage), ignores, or has on an Anki card
 * still being learned or not studied yet, for the episode preparation panel and the book reader. Ids in none of the
 * lists are unknown. With `ranks: true`, also the frequency rank of the ones that are common.
 */
export async function lookupVocabularyWordStates(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;
  const raw: unknown = req.body?.ids;
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    raw.length > VOCABULARY_LOOKUP_MAX_IDS ||
    raw.some((id) => !Number.isInteger(id) || (id as number) <= 0 || (id as number) > MAX_WORD_ID)
  ) {
    res
      .status(400)
      .json({ code: 'INVALID_REQUEST', detail: `ids must be 1 to ${VOCABULARY_LOOKUP_MAX_IDS} word ids.` });
    return;
  }
  const ids = [...new Set(raw as number[])];

  const [detailed, vocab, ranks] = await Promise.all([
    loadUserDetailedVocabulary(AppDataSource, userId),
    getCachedUserVocabulary(AppDataSource, userId, req.user?.vocabularyRevision ?? 0),
    req.body.ranks === true ? commonRanks(ids) : undefined,
  ]);
  const known: number[] = [];
  const ignored: number[] = [];
  const learning: number[] = [];
  /** Of `learning`, the ones whose card was never studied. */
  const fresh: number[] = [];
  for (const id of ids) {
    if (vocab.ignoredSet.has(id)) ignored.push(id);
    else if (vocab.knownSet.has(id)) known.push(id);
    else {
      const state = detailed.get(id)?.state ?? VOCAB_STATE.UNKNOWN;
      if (isStudied(state)) learning.push(id);
      if (state === VOCAB_STATE.NEW) fresh.push(id);
    }
  }
  res.json({ known, ignored, learning, new: fresh, revision: vocab.revision, ranks });
}

async function commonRanks(ids: number[]): Promise<Record<number, number>> {
  const rows: Array<{ word_id: number; rank: number }> = await AppDataSource.query(
    `SELECT word_id, rank FROM dict.frequency WHERE word_id = ANY($1::int[]) AND rank <= $2`,
    [ids, VOCABULARY_LOOKUP_MAX_RANK],
  );
  return Object.fromEntries(rows.map(({ word_id, rank }) => [word_id, rank]));
}

/** What the reader sends at once: a page first, then a piece of the book at a time. */
const MAX_SENTENCES = 1_000;
const MAX_SENTENCES_CHARS = 24_000;

/**
 * The dictionary words of the sentences of a book, for the reader to colour by the reader's vocabulary. Signed-in only and
 * limited per account: a whole book is seconds of parsing. The text is the reader's, so it is not stored or logged.
 */
export async function findSentenceWords(req: Request, res: Response): Promise<void> {
  if (!requireUserId(req, res)) return;
  const sentences: unknown = req.body?.sentences;
  if (
    !Array.isArray(sentences) ||
    sentences.length === 0 ||
    sentences.length > MAX_SENTENCES ||
    !sentences.every((sentence): sentence is string => typeof sentence === 'string') ||
    sentences.reduce((chars, sentence) => chars + sentence.length, 0) > MAX_SENTENCES_CHARS
  ) {
    res.status(400).json({
      code: 'INVALID_REQUEST',
      detail: `sentences must be 1 to ${MAX_SENTENCES} strings of ${MAX_SENTENCES_CHARS} characters in all.`,
    });
    return;
  }
  res.json(await wordsOfSentences(sentences));
}

export async function listUserVocabularyWords(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const stateParam = typeof req.query.state === 'string' ? req.query.state : 'all';
  const sourceParam = typeof req.query.source === 'string' && req.query.source !== 'all' ? req.query.source : null;
  const qParam = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const sortParam = typeof req.query.sort === 'string' ? req.query.sort : 'default';
  const dirParam = req.query.dir === 'desc' ? 'DESC' : 'ASC';
  const limit = readBoundedInt(req.query.limit, { min: 1, max: 100, fallback: 25 });
  const offset = readBoundedInt(req.query.offset, { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 });
  if (limit === null || offset === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'limit and offset must be integers.' });
    return;
  }

  const leechesOnly = stateParam === 'leeches';
  const isWanted = statesWanted(stateParam);

  const detailed = await loadUserDetailedVocabulary(AppDataSource, userId);
  const matchingIds: number[] = [];
  for (const [wordId, entry] of detailed.entries()) {
    if (entry.state === VOCAB_STATE.UNKNOWN) continue;
    if (leechesOnly && !entry.isLeech) continue;
    if (!isWanted(entry)) continue;
    if (sourceParam) {
      if (sourceParam.startsWith('word_set:')) {
        const slug = sourceParam.slice('word_set:'.length);
        if (!entry.contributors.some((c) => c.source === 'word_set' && c.wordSetSlug === slug)) continue;
      } else if (!entry.contributors.some((c) => c.source === sourceParam)) {
        continue;
      }
    }
    matchingIds.push(wordId);
  }

  if (matchingIds.length === 0) {
    res.json({ total: 0, words: [] });
    return;
  }

  if (leechesOnly && sortParam === 'default') {
    matchingIds.sort((a, b) => (detailed.get(b)?.lapses ?? 0) - (detailed.get(a)?.lapses ?? 0) || a - b);
  }

  const orderByClause =
    sortParam === 'word'
      ? `headword ${dirParam} NULLS LAST, word_id ASC`
      : sortParam === 'meaning'
        ? `LOWER(COALESCE(gloss, '')) ${dirParam}, word_id ASC`
        : leechesOnly
          ? `array_position($1::int[], word_id) ASC`
          : `rank ASC NULLS LAST, word_id ASC`;

  const escapedQ = qParam ? `%${qParam.replace(/[\\%_]/g, '\\$&')}%` : null;

  const rows: Array<{
    word_id: number;
    headword: string | null;
    reading: string | null;
    gloss: string | null;
    rank: number | null;
    jlpt: number | null;
    total_count: number;
  }> = await AppDataSource.query(
    `WITH resolved AS (
       SELECT w.id AS word_id,
              ${writtenSql('w.id')} AS headword,
              (SELECT f.text FROM dict.form f WHERE f.word_id = w.id AND f.active = true AND f.kana = true ORDER BY f.idx LIMIT 1) AS reading,
              (SELECT (s.glosses->0->>'text') FROM dict.sense s WHERE s.word_id = w.id AND s.lang = 'eng' ORDER BY s.idx LIMIT 1) AS gloss,
              fr.rank,
              j.level AS jlpt
         FROM dict.word w
         LEFT JOIN dict.frequency fr ON fr.word_id = w.id
         LEFT JOIN dict.jlpt j ON j.word_id = w.id
        WHERE w.id = ANY($1::int[])
     ),
     filtered AS (
       SELECT *
         FROM resolved
        WHERE ($4::text IS NULL
               OR headword ILIKE $4 ESCAPE '\\'
               OR COALESCE(reading, '') ILIKE $4 ESCAPE '\\'
               OR COALESCE(gloss, '') ILIKE $4 ESCAPE '\\')
     )
     SELECT *, COUNT(*) OVER()::int AS total_count
       FROM filtered
      ORDER BY ${orderByClause}
      LIMIT $2 OFFSET $3`,
    [matchingIds, limit, offset, escapedQ],
  );

  const total = rows[0]?.total_count ?? 0;
  const places = await wordPlaces(
    AppDataSource,
    userId,
    rows.map((r) => spokenWord(r.word_id)),
  );

  res.json({
    total,
    words: rows.map((r) => {
      const entry = detailed.get(r.word_id);
      return {
        wordId: r.word_id,
        headword: r.headword ?? '',
        reading: r.reading ?? null,
        gloss: r.gloss ?? '',
        rank: r.rank ?? null,
        jlpt: r.jlpt ? `N${r.jlpt}` : null,
        state: entry ? unifiedStateOf(entry.state, entry.source) : 'unknown',
        lapses: entry?.lapses ?? 0,
        isLeech: entry?.isLeech ?? false,
        cardCount: entry?.cardCount ?? 0,
        suspendedCount: entry?.suspendedCount ?? 0,
        source: entry?.source ?? 'manual',
        sourceLabel: entry?.wordSetName ?? null,
        sources: entry?.contributors ?? [],
        ...studiedApart(entry),
        ...places.get(spokenWord(r.word_id)),
      };
    }),
  });
}

export async function exportUserVocabulary(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const format = req.query.format === 'txt' ? 'txt' : 'json';
  const stateParam = typeof req.query.state === 'string' ? req.query.state : 'all';
  const isWanted = statesWanted(stateParam);

  const effective = await loadUserEffectiveVocabulary(AppDataSource, userId);
  const selected: Array<{ wordId: number; state: UnifiedVocabState; source: string }> = [];
  for (const [wordId, entry] of effective.entries()) {
    if (entry.state === VOCAB_STATE.UNKNOWN) continue;
    if (!isWanted(entry)) continue;
    selected.push({
      wordId,
      state: unifiedStateOf(entry.state, entry.source),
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
      `SELECT ${writtenSql('w.id')} AS headword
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
    counts: vocabCounts(merged),
  });
}

async function fetchJpdbItemsFromApi(apiKey: string): Promise<AnkiNoteItem[]> {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };

  const jpdbPost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
    const resp = await fetch(`https://jpdb.io/api/v1/${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (resp.status === 401 || resp.status === 403) {
      throw Object.assign(new Error('Invalid JPDB API key.'), { statusCode: 400 });
    }
    if (!resp.ok) {
      throw Object.assign(new Error(`JPDB API error (${resp.status}).`), {
        statusCode: 502,
        upstreamStatus: resp.status,
      });
    }
    return (await resp.json()) as T;
  };

  const decksRes = await jpdbPost<{ decks?: Array<[number]> }>('list-user-decks', { fields: ['id'] });
  const deckIds: Array<number | string> = [
    'blacklist',
    'never-forget',
    ...(decksRes.decks ?? []).map((d) => d[0]).filter((id) => Number.isInteger(id)),
  ];

  const pairKeys = new Set<string>();
  const pairs: Array<[number, number]> = [];

  for (const id of deckIds) {
    try {
      const vocabRes = await jpdbPost<{ vocabulary?: Array<[number, number]> }>('deck/list-vocabulary', { id });
      for (const pair of vocabRes.vocabulary ?? []) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const key = `${pair[0]}:${pair[1]}`;
        if (pairKeys.has(key)) continue;
        pairKeys.add(key);
        pairs.push([pair[0], pair[1]]);
      }
    } catch (err) {
      // A built-in deck may answer 404 on an account that never used it. Any other failure would replace the
      // user's JPDB words with a partial list, so the import stops instead.
      if (typeof id === 'string' && (err as { upstreamStatus?: number }).upstreamStatus === 404) continue;
      throw err;
    }
  }

  if (pairs.length === 0) return [];

  const items: AnkiNoteItem[] = [];
  const BATCH = 500;
  for (let i = 0; i < pairs.length; i += BATCH) {
    const slice = pairs.slice(i, i + BATCH);
    const lookupRes = await jpdbPost<{ vocabulary_info?: Array<[string, string, unknown]> }>('lookup-vocabulary', {
      list: slice,
      fields: ['spelling', 'reading', 'card_state'],
    });
    const infos = lookupRes.vocabulary_info ?? [];
    for (let j = 0; j < infos.length; j++) {
      const row = infos[j];
      const pair = slice[j];
      if (!row || !pair) continue;
      const [spelling, reading, cardState] = row;
      const mapped = mapJpdbCardState(cardState);
      if (!mapped || typeof spelling !== 'string' || !spelling.trim()) continue;
      items.push({
        noteId: pair[0],
        rawWord: spelling.trim(),
        rawReading: typeof reading === 'string' && reading.trim() ? reading.trim() : undefined,
        intervalDays: mapped === VOCAB_STATE.KNOWN ? 30 : 1,
        reps: 1,
        explicitState: mapped,
        observedAtMs: Date.now(),
      });
    }
  }

  return items;
}

export async function importJpdbVocabulary(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
  const reviewsJson = req.body?.reviewsJson;

  if (!apiKey && !reviewsJson) {
    res
      .status(400)
      .json({ code: 'INVALID_REQUEST', detail: 'Provide either a JPDB API key or a reviews.json export.' });
    return;
  }

  let items: AnkiNoteItem[] = [];
  if (reviewsJson) {
    items = parseJpdbReviewsJson(reviewsJson);
  }
  if (apiKey) {
    try {
      const apiItems = await fetchJpdbItemsFromApi(apiKey);
      // Merge API items with reviews.json (API card_state is authoritative for current status).
      if (items.length === 0) {
        items = apiItems;
      } else {
        const byWord = new Map<string, AnkiNoteItem>();
        for (const it of items) byWord.set(`${it.rawWord}|${it.rawReading ?? ''}`, it);
        for (const it of apiItems) byWord.set(`${it.rawWord}|${it.rawReading ?? ''}`, it);
        items = [...byWord.values()];
      }
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode ?? 502;
      const detail = error instanceof Error ? error.message : 'Failed to fetch vocabulary from JPDB.';
      res.status(status).json({ code: status === 400 ? 'INVALID_REQUEST' : 'UPSTREAM_ERROR', detail });
      return;
    }
  }

  if (items.length === 0) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'No studied vocabulary cards found in JPDB payload.' });
    return;
  }

  const [lookup, aliasRows] = await Promise.all([
    loadWordAttributionLookup(),
    AppDataSource.query(`SELECT raw, word_id FROM "UserVocabularyAlias" WHERE user_id = $1`, [userId]) as Promise<
      Array<{ raw: string; word_id: number | null }>
    >,
  ]);
  const aliases = new Map<string, number | null>(aliasRows.map((r) => [r.raw, r.word_id]));
  const result = matchAnkiItems(items, lookup, aliases, { matureIntervalDays: 21, includeSuspended: false });

  const merged = await replaceSourceVocabulary(
    AppDataSource,
    userId,
    'jpdb',
    result.matched.map((m) => m.wordId),
    result.matched.map((m) => m.state),
    result.matched.map((m) => m.observedAtMs),
  );

  res.json({
    source: 'jpdb',
    matched: result.matched.length,
    ambiguous: result.ambiguous.length,
    unmatched: result.unmatched.length,
    revision: merged.revision,
    counts: vocabCounts(merged),
  });
}

export async function importWaniKaniVocabulary(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
  if (!apiKey) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'WaniKani API token is required.' });
    return;
  }

  const minKnownStage = readBoundedInt(req.body?.minKnownStage, { min: 1, max: 9, fallback: 5 });
  if (minKnownStage === null) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'minKnownStage must be an integer.' });
    return;
  }
  const includeLearning = req.body?.includeLearning !== false;

  const wkHeaders = {
    Authorization: `Bearer ${apiKey}`,
    'Wanikani-Revision': '20170710',
  };

  const wkGet = async <T>(url: string): Promise<T> => {
    const resp = await fetch(url, { headers: wkHeaders, signal: AbortSignal.timeout(20_000) });
    if (resp.status === 401 || resp.status === 403) {
      throw Object.assign(new Error('Invalid WaniKani API token.'), { statusCode: 400 });
    }
    if (!resp.ok) {
      throw Object.assign(new Error(`WaniKani API error (${resp.status}).`), { statusCode: 502 });
    }
    return (await resp.json()) as T;
  };

  const assignments: WaniKaniAssignmentInput[] = [];
  const subjects = new Map<number, WaniKaniSubjectInput>();

  try {
    type WkAssignmentsPage = {
      pages?: { next_url?: string | null };
      data?: Array<{
        data?: { subject_id?: number; srs_stage?: number; passed_at?: string | null; started_at?: string | null };
        data_updated_at?: string;
      }>;
    };
    let nextUrl: string | null =
      'https://api.wanikani.com/v2/assignments?subject_types=vocabulary,kana_vocabulary&started=true';
    let pageGuard = 0;
    while (nextUrl && pageGuard < 30) {
      pageGuard++;
      const page: WkAssignmentsPage = await wkGet<WkAssignmentsPage>(nextUrl);

      for (const row of page.data ?? []) {
        const d = row.data;
        if (!d?.subject_id || !d.srs_stage || d.srs_stage < 1) continue;
        const tsRaw = d.passed_at ?? row.data_updated_at ?? d.started_at;
        const parsedTs = tsRaw ? Date.parse(tsRaw) : Date.now();
        assignments.push({
          subjectId: d.subject_id,
          srsStage: d.srs_stage,
          observedAtMs: Number.isFinite(parsedTs) ? parsedTs : Date.now(),
        });
      }
      nextUrl = page.pages?.next_url ?? null;
    }

    const uniqueSubjectIds = [...new Set(assignments.map((a) => a.subjectId))];
    const BATCH = 500;
    for (let i = 0; i < uniqueSubjectIds.length; i += BATCH) {
      const slice = uniqueSubjectIds.slice(i, i + BATCH);
      const subjRes = await wkGet<{
        data?: Array<{
          id?: number;
          data?: { characters?: string; readings?: Array<{ reading?: string; primary?: boolean }> };
        }>;
      }>(`https://api.wanikani.com/v2/subjects?ids=${slice.join(',')}`);

      for (const row of subjRes.data ?? []) {
        if (!row.id || !row.data?.characters) continue;
        const primaryReading = row.data.readings?.find((r) => r.primary)?.reading ?? row.data.readings?.[0]?.reading;
        subjects.set(row.id, {
          id: row.id,
          characters: row.data.characters,
          reading: primaryReading,
        });
      }
    }
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode ?? 502;
    const detail = error instanceof Error ? error.message : 'Failed to fetch vocabulary from WaniKani.';
    res.status(status).json({ code: status === 400 ? 'INVALID_REQUEST' : 'UPSTREAM_ERROR', detail });
    return;
  }

  const items = buildWaniKaniImportItems(assignments, subjects, { minKnownStage, includeLearning });
  if (items.length === 0) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'No started WaniKani vocabulary items found.' });
    return;
  }

  const [lookup, aliasRows] = await Promise.all([
    loadWordAttributionLookup(),
    AppDataSource.query(`SELECT raw, word_id FROM "UserVocabularyAlias" WHERE user_id = $1`, [userId]) as Promise<
      Array<{ raw: string; word_id: number | null }>
    >,
  ]);
  const aliases = new Map<string, number | null>(aliasRows.map((r) => [r.raw, r.word_id]));
  const result = matchAnkiItems(items, lookup, aliases, { matureIntervalDays: 21, includeSuspended: false });

  const merged = await replaceSourceVocabulary(
    AppDataSource,
    userId,
    'wanikani',
    result.matched.map((m) => m.wordId),
    result.matched.map((m) => m.state),
    result.matched.map((m) => m.observedAtMs),
  );

  res.json({
    source: 'wanikani',
    matched: result.matched.length,
    ambiguous: result.ambiguous.length,
    unmatched: result.unmatched.length,
    revision: merged.revision,
    counts: vocabCounts(merged),
  });
}

const DELETABLE_SOURCES = new Set(['anki', 'jpdb', 'wanikani', 'jiten', 'text', 'export', 'frequency', 'manual']);

export async function deleteVocabularySource(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const source = typeof req.params.source === 'string' ? req.params.source : '';
  if (!DELETABLE_SOURCES.has(source)) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'Invalid vocabulary source.' });
    return;
  }

  const merged = await deleteSourceVocabulary(
    AppDataSource,
    userId,
    source as 'anki' | 'jpdb' | 'wanikani' | 'jiten' | 'text' | 'export' | 'frequency' | 'manual',
  );
  res.json({
    source,
    revision: merged.revision,
    counts: vocabCounts(merged),
  });
}

export async function forgetDeletedDeck(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const deckId = readPositiveInt(req.params.deckId);
  if (!deckId) {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'Invalid deck id.' });
    return;
  }

  const result = await forgetDeletedDeckKnown(AppDataSource, userId, deckId);
  if (!result.found) {
    res.status(404).json({ code: 'NOT_FOUND', detail: 'Deleted deck not found.' });
    return;
  }

  const merged = result.merged ?? (await recomputeUserVocabulary(AppDataSource, userId));
  res.json({
    deckId,
    revision: merged.revision,
    counts: vocabCounts(merged),
  });
}

export async function dismissNonWordUnmatched(req: Request, res: Response): Promise<void> {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const rows: Array<{ raw: string }> = await AppDataSource.query(
    `SELECT DISTINCT raw FROM "UserVocabularyUnmatched"
      WHERE user_id = $1 AND reason IN ('non_word', 'sentence', 'empty')`,
    [userId],
  );

  if (rows.length > 0) {
    const raws = rows.map((r) => r.raw);
    await AppDataSource.query(
      `INSERT INTO "UserVocabularyAlias" (user_id, raw, word_id, updated_at)
       SELECT $1, r, NULL, now() FROM unnest($2::text[]) AS r
       ON CONFLICT (user_id, raw) DO UPDATE SET word_id = NULL, updated_at = now()`,
      [userId, raws],
    );
    await AppDataSource.query(
      `DELETE FROM "UserVocabularyUnmatched"
        WHERE user_id = $1 AND reason IN ('non_word', 'sentence', 'empty')`,
      [userId],
    );
  }

  res.json({ dismissed: rows.length });
}
