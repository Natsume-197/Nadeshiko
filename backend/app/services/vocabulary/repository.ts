import { EntityManager, type DataSource } from 'typeorm';
import { knowledgeOf, type StartAnswer } from '@brigadasos/nadeshiko-shared/startLevels';
import { invalidateUserCache } from '@app/middleware/authCacheStore';
import {
  derivationCategoriesFor,
  effectiveDerivationGroups,
  loadDerivationIndex,
} from '@app/services/dictionary/derivations';
import { changeStudy, type Db } from '@app/services/study/db';
import { spokenWord } from '@app/services/study/spokenWords';
import { leechesOf, syncStudyVocabulary } from '@app/services/study/vocabulary';
import { mergeVocabularyProfile, resolveEffectiveVocabulary, resolveEffectiveVocabularyDetailed } from './merge';
import { vocabularyProfileCache } from './profileCache';
import { loadWordSetsMap } from './wordSets';
import {
  VOCAB_STATE,
  type CachedUserVocabulary,
  type ManualMarkEntry,
  type MergedVocabularyProfile,
  type PackedSourceEntries,
  type SubscribedWordSetInput,
  type VocabStateCode,
  type WordSetStateCode,
} from './types';

const MAX_CAS_RETRIES = 4;

/** Whether a row of `UserVocabulary` has to be merged again: the derivation families or the counts were reset since, or
 * another version of the app wrote it during a deploy, without the counts that it did not have. */
export const STALE_PROFILE_SQL = `(covered_ids IS NULL OR counted_revision IS DISTINCT FROM revision)`;

/** A transaction has one connection: queue its queries instead of overlapping them (`pg` deprecates overlap). */
function serializeQueries(manager: EntityManager): Pick<EntityManager, 'query'> {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    query: (sql: string, params?: unknown[]) => {
      const run = tail.then(() => manager.query(sql, params));
      tail = run.catch(() => undefined);
      return run;
    },
  } as Pick<EntityManager, 'query'>;
}

/** Loads the merged vocabulary profile for search, hitting the in-process LRU first. */
export async function getCachedUserVocabulary(
  dataSource: DataSource,
  userId: number,
  revision: number,
): Promise<CachedUserVocabulary> {
  const hit = vocabularyProfileCache.get(userId, revision);
  if (hit) return hit;

  const rows: Array<{
    known_ids: number[];
    ignored_ids: number[];
    covered_ids: number[];
    revision: number;
    needs_recompute: boolean;
  }> = await dataSource.query(
    `SELECT known_ids, ignored_ids, covered_ids, revision, ${STALE_PROFILE_SQL} AS needs_recompute
       FROM "UserVocabulary" WHERE user_id = $1`,
    [userId],
  );

  const row = rows[0];
  if (!row) {
    return vocabularyProfileCache.set(userId, revision, [], []);
  }
  if (row.needs_recompute) {
    // Sync study cards and merge again, once.
    const merged =
      (await syncStudyVocabulary(dataSource, userId)) ?? (await recomputeUserVocabulary(dataSource, userId));
    return (
      vocabularyProfileCache.get(userId, merged.revision) ??
      vocabularyProfileCache.set(userId, merged.revision, merged.knownIds, merged.ignoredIds, merged.coveredIds)
    );
  }
  return vocabularyProfileCache.set(userId, row.revision, row.known_ids ?? [], row.ignored_ids ?? [], row.covered_ids);
}

/**
 * Recomputes `UserVocabulary` from all per-user sources (`UserVocabularyMark`, `UserVocabularySource`,
 * `UserWordSet`, and `User.frequency_bootstrap_rank`) and bumps `User.vocabulary_revision` with compare-and-set
 * retry so concurrent writers never lose an update.
 */
export async function recomputeUserVocabulary(
  db: DataSource | EntityManager,
  userId: number,
): Promise<MergedVocabularyProfile & { revision: number }> {
  // Inside a transaction (`EntityManager`) the per-user reads and writes join it, one at a time on its single
  // connection; the shared word-set and derivation caches still load through the pool.
  const dataSource = db instanceof EntityManager ? serializeQueries(db) : db;
  const loaderSource: DataSource = db instanceof EntityManager ? db.connection : db;
  const [wordSetsMap, derivations] = await Promise.all([
    loadWordSetsMap(loaderSource),
    loadDerivationIndex(loaderSource),
  ]);

  for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
    const [userRows, markRows, sourceRows, subRows] = await Promise.all([
      dataSource.query(
        `SELECT vocabulary_revision, frequency_bootstrap_rank, derivation_groups FROM "User" WHERE id = $1`,
        [userId],
      ) as Promise<
        Array<{
          vocabulary_revision: number;
          frequency_bootstrap_rank: number | null;
          derivation_groups: string[] | null;
        }>
      >,
      dataSource.query(
        `SELECT word_id, state, EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_ms
           FROM "UserVocabularyMark" WHERE user_id = $1`,
        [userId],
      ) as Promise<Array<{ word_id: number; state: VocabStateCode; updated_ms: string }>>,
      dataSource.query(`SELECT source, word_ids, states, observed_at FROM "UserVocabularySource" WHERE user_id = $1`, [
        userId,
      ]) as Promise<
        Array<{
          source: PackedSourceEntries['source'];
          word_ids: number[];
          states: VocabStateCode[];
          observed_at: string[];
        }>
      >,
      dataSource.query(`SELECT set_id, state FROM "UserWordSet" WHERE user_id = $1`, [userId]) as Promise<
        Array<{ set_id: number; state: WordSetStateCode }>
      >,
    ]);

    const userRow = userRows[0];
    if (!userRow) {
      throw new Error(`User ${userId} not found`);
    }

    let bootstrapWordIds: number[] = [];
    if (userRow.frequency_bootstrap_rank && userRow.frequency_bootstrap_rank > 0) {
      const bootRows: Array<{ word_id: number }> = await dataSource.query(
        `SELECT f.word_id
           FROM dict.frequency f
           JOIN dict.word w ON w.id = f.word_id
          WHERE w.source = 'jmdict' AND w.active = true AND f.rank <= $1`,
        [userRow.frequency_bootstrap_rank],
      );
      bootstrapWordIds = bootRows.map((r) => r.word_id);
    }

    const marks: ManualMarkEntry[] = markRows.map((r) => ({
      wordId: r.word_id,
      state: r.state,
      updatedAtMs: Math.round(Number(r.updated_ms)),
    }));

    const sources: PackedSourceEntries[] = sourceRows.map((r) => ({
      source: r.source,
      wordIds: r.word_ids ?? [],
      states: r.states ?? [],
      observedAt: (r.observed_at ?? []).map((v) => Number(v)),
    }));

    const wordSets: SubscribedWordSetInput[] = [];
    for (const sub of subRows) {
      const ws = wordSetsMap.get(sub.set_id);
      if (!ws) continue;
      wordSets.push({
        setId: ws.id,
        slug: ws.slug,
        state: sub.state,
        wordIds: ws.wordIds,
      });
    }

    const merged = mergeVocabularyProfile({
      marks,
      sources,
      wordSets,
      bootstrapWordIds,
      derivations,
      derivationCategories: derivationCategoriesFor(effectiveDerivationGroups(userRow.derivation_groups)),
    });
    const nextRevision = userRow.vocabulary_revision + 1;

    // Atomic CAS on User.vocabulary_revision + upsert UserVocabulary
    // A CTE, because TypeORM hands back a raw `UPDATE ... RETURNING` as [rows, count]: `updated.length` was always
    // 2, so a lost race was never noticed.
    const updated: Array<{ vocabulary_revision: number }> = await dataSource.query(
      `WITH u AS (
         UPDATE "User"
            SET vocabulary_revision = $3
          WHERE id = $1 AND vocabulary_revision = $2
        RETURNING vocabulary_revision
       )
       SELECT vocabulary_revision FROM u`,
      [userId, userRow.vocabulary_revision, nextRevision],
    );

    if (updated.length === 0) {
      // Another writer raced us; re-read and retry cleanly.
      continue;
    }

    await dataSource.query(
      `INSERT INTO "UserVocabulary" (user_id, known_ids, ignored_ids, covered_ids, known_count, mature_count, mastered_count, young_count, learning_count, ignored_count, revision, counted_revision, new_count, suspended_count, updated_at)
       VALUES ($1, $2::int[], $3::int[], $8::int[], $4, $10, $11, $12, $5, $6, $7, $7, $9, $13, now())
       ON CONFLICT (user_id) DO UPDATE SET
         known_ids = EXCLUDED.known_ids,
         ignored_ids = EXCLUDED.ignored_ids,
         covered_ids = EXCLUDED.covered_ids,
         known_count = EXCLUDED.known_count,
         mature_count = EXCLUDED.mature_count,
         mastered_count = EXCLUDED.mastered_count,
         young_count = EXCLUDED.young_count,
         learning_count = EXCLUDED.learning_count,
         ignored_count = EXCLUDED.ignored_count,
         new_count = EXCLUDED.new_count,
         suspended_count = EXCLUDED.suspended_count,
         revision = EXCLUDED.revision,
         counted_revision = EXCLUDED.counted_revision,
         updated_at = now()`,
      [
        userId,
        merged.knownIds,
        merged.ignoredIds,
        merged.knownCount,
        merged.learningCount,
        merged.ignoredCount,
        nextRevision,
        merged.coveredIds,
        merged.newCount,
        merged.matureCount,
        merged.masteredCount,
        merged.youngCount,
        merged.suspendedCount,
      ],
    );

    vocabularyProfileCache.set(userId, nextRevision, merged.knownIds, merged.ignoredIds, merged.coveredIds);
    invalidateUserCache(userId);
    return { ...merged, revision: nextRevision };
  }

  throw new Error(`Could not update vocabulary for user ${userId} after ${MAX_CAS_RETRIES} concurrent retries`);
}

/** A word the reader says they know or do not want stops coming up in their reviews (task 73); any other mark, or none,
 * brings it back. One they say they do not know comes now: only its date moves, and how it goes says the rest. */
async function pauseStudyCards(
  db: Db,
  userId: number,
  wordIds: readonly number[],
  state: VocabStateCode | null,
): Promise<void> {
  const paused = state === VOCAB_STATE.KNOWN || state === VOCAB_STATE.IGNORED;
  const words = [userId, wordIds.map(spokenWord)];
  await db.query(
    `UPDATE "StudyCard" SET suspended_at = ${paused ? 'COALESCE(suspended_at, now())' : 'NULL'}
      WHERE user_id = $1 AND word_id = ANY($2::int[]) AND kind = 0`,
    words,
  );
  if (state !== VOCAB_STATE.UNKNOWN) return;
  await db.query(
    `UPDATE "StudyCard" SET due_at = now()
      WHERE user_id = $1 AND word_id = ANY($2::int[]) AND kind = 0 AND state = 2 AND due_at > now()`,
    words,
  );
}

export async function setManualMark(
  dataSource: DataSource,
  userId: number,
  wordId: number,
  state: VocabStateCode | null,
): Promise<MergedVocabularyProfile & { revision: number }> {
  return setManualMarksBulk(dataSource, userId, [wordId], state);
}

/** What the reader says of these words, or null for nothing. That they do not know one, or no longer ignore it, takes
 * back what they had said, and is only written down where something else still has it as known or ignored. */
export async function setManualMarksBulk(
  dataSource: DataSource,
  userId: number,
  wordIds: readonly number[],
  state: VocabStateCode | null,
): Promise<MergedVocabularyProfile & { revision: number }> {
  let uniqueIds = [...new Set(wordIds)];
  if (uniqueIds.length === 0) {
    return recomputeUserVocabulary(dataSource, userId);
  }
  if (state === VOCAB_STATE.UNKNOWN) {
    const left = await setManualMarksBulk(dataSource, userId, uniqueIds, null);
    const claimed = new Set([...left.knownIds, ...left.ignoredIds, ...left.coveredIds]);
    uniqueIds = uniqueIds.filter((id) => claimed.has(id));
    if (uniqueIds.length === 0) return left;
  }
  await changeStudy(dataSource, userId, async (db) => {
    if (state === null) {
      await db.query(`DELETE FROM "UserVocabularyMark" WHERE user_id = $1 AND word_id = ANY($2::int[])`, [
        userId,
        uniqueIds,
      ]);
    } else {
      await db.query(
        `INSERT INTO "UserVocabularyMark" (user_id, word_id, state, updated_at)
         SELECT $1, id, $3, now() FROM unnest($2::int[]) AS id
         ON CONFLICT (user_id, word_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
        [userId, uniqueIds, state],
      );
    }
    await pauseStudyCards(db, userId, uniqueIds, state);
  });
  // What the cards say of a word depends on its mark.
  return (await syncStudyVocabulary(dataSource, userId)) ?? recomputeUserVocabulary(dataSource, userId);
}

/** Takes back what the reader said of these words, where it was one of `states`, and tells what it was. */
export async function takeBackMarks(
  dataSource: DataSource,
  userId: number,
  wordIds: readonly number[],
  states: readonly VocabStateCode[],
): Promise<Array<{ wordId: number; state: VocabStateCode }>> {
  const marks: Array<{ wordId: number; state: VocabStateCode }> = await dataSource.query(
    `SELECT word_id AS "wordId", state FROM "UserVocabularyMark"
      WHERE user_id = $1 AND word_id = ANY($2::int[]) AND state = ANY($3::smallint[]) ORDER BY word_id`,
    [userId, wordIds, states],
  );
  const marked = marks.map(({ wordId }) => wordId);
  if (marked.length > 0) await setManualMarksBulk(dataSource, userId, marked, null);
  return marks;
}

/** Takes back every mark, and with the ones that paused a word's cards, the pause. The profile is merged by the caller. */
export async function clearManualMarks(dataSource: DataSource, userId: number): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    const marks: Array<{ word_id: number; state: VocabStateCode }> = await db.query(
      `WITH d AS (DELETE FROM "UserVocabularyMark" WHERE user_id = $1 RETURNING word_id, state)
       SELECT word_id, state FROM d`,
      [userId],
    );
    const paused = marks.filter(({ state }) => state === VOCAB_STATE.KNOWN || state === VOCAB_STATE.IGNORED);
    await pauseStudyCards(
      db,
      userId,
      paused.map((mark) => mark.word_id),
      null,
    );
  });
  await syncStudyVocabulary(dataSource, userId);
}

export async function setWordSetSubscription(
  dataSource: DataSource,
  userId: number,
  setId: number,
  state: WordSetStateCode | null,
): Promise<MergedVocabularyProfile & { revision: number }> {
  if (state === null) {
    await dataSource.query(`DELETE FROM "UserWordSet" WHERE user_id = $1 AND set_id = $2`, [userId, setId]);
  } else {
    await dataSource.query(
      `INSERT INTO "UserWordSet" (user_id, set_id, state, created_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (user_id, set_id) DO UPDATE SET state = EXCLUDED.state, created_at = now()`,
      [userId, setId, state],
    );
  }
  return recomputeUserVocabulary(dataSource, userId);
}

export async function setFrequencyBootstrap(
  dataSource: DataSource,
  userId: number,
  rank: number | null,
): Promise<MergedVocabularyProfile & { revision: number }> {
  const clamped = rank === null ? null : Math.max(0, Math.min(50_000, Math.round(rank)));
  await dataSource.query(`UPDATE "User" SET frequency_bootstrap_rank = $2 WHERE id = $1`, [userId, clamped]);
  return recomputeUserVocabulary(dataSource, userId);
}

/**
 * Saves how much Japanese a reader says they know, in place of what they said before: the most common words and the JLPT
 * lists of that level. The lists past it go, or whoever corrects their level would keep the words of the old one. Their
 * marks, their cards and what other apps say stay, and so does a list that they do not want to see.
 */
export async function setStartLevel(
  dataSource: DataSource,
  userId: number,
  answer: StartAnswer,
): Promise<MergedVocabularyProfile & { revision: number }> {
  const { rank, lists, past } = knowledgeOf(answer);
  const sets = [...(await loadWordSetsMap(dataSource)).values()];
  const idsOf = (slugs: readonly string[]) => sets.filter(({ slug }) => slugs.includes(slug)).map(({ id }) => id);
  return changeStudy(dataSource, userId, async (db) => {
    await db.query(`UPDATE "User" SET frequency_bootstrap_rank = $2 WHERE id = $1`, [userId, rank]);
    await db.query(`DELETE FROM "UserWordSet" WHERE user_id = $1 AND set_id = ANY($2::int[]) AND state = $3`, [
      userId,
      idsOf(past),
      VOCAB_STATE.KNOWN,
    ]);
    await db.query(
      `INSERT INTO "UserWordSet" (user_id, set_id, state, created_at)
       SELECT $1, id, $3, now() FROM unnest($2::int[]) AS id
       ON CONFLICT (user_id, set_id) DO NOTHING`,
      [userId, idsOf(lists), VOCAB_STATE.KNOWN],
    );
    return recomputeUserVocabulary(db, userId);
  });
}

/** Saves the derivation families a reader has on (`DERIVATION_GROUPS` keys) and merges the profile again. */
export async function setDerivationGroups(
  dataSource: DataSource,
  userId: number,
  groups: readonly string[],
): Promise<MergedVocabularyProfile & { revision: number }> {
  await dataSource.query(`UPDATE "User" SET derivation_groups = $2::text[] WHERE id = $1`, [userId, groups]);
  return recomputeUserVocabulary(dataSource, userId);
}

export async function replaceSourceVocabulary(
  dataSource: DataSource | EntityManager,
  userId: number,
  source: PackedSourceEntries['source'],
  wordIds: readonly number[],
  states: readonly VocabStateCode[],
  observedAt: readonly number[],
  lapses: readonly number[] = [],
  isLeech: readonly boolean[] = [],
  cardCount: readonly number[] = [],
  suspendedCount: readonly number[] = [],
  noteIds: readonly number[] = [],
): Promise<MergedVocabularyProfile & { revision: number }> {
  await dataSource.query(
    `INSERT INTO "UserVocabularySource" (user_id, source, word_ids, states, observed_at, lapses, is_leech, card_count, suspended_count, note_ids, revision, updated_at)
     VALUES ($1, $2, $3::int[], $4::smallint[], $5::bigint[], $6::smallint[], $7::boolean[], $8::smallint[], $9::smallint[], $10::bigint[], 1, now())
     ON CONFLICT (user_id, source) DO UPDATE SET
       word_ids = EXCLUDED.word_ids,
       states = EXCLUDED.states,
       observed_at = EXCLUDED.observed_at,
       lapses = EXCLUDED.lapses,
       is_leech = EXCLUDED.is_leech,
       card_count = EXCLUDED.card_count,
       suspended_count = EXCLUDED.suspended_count,
       note_ids = EXCLUDED.note_ids,
       revision = "UserVocabularySource".revision + 1,
       updated_at = now()`,
    [userId, source, wordIds, states, observedAt, lapses, isLeech, cardCount, suspendedCount, noteIds],
  );
  return recomputeUserVocabulary(dataSource, userId);
}

export async function deleteSourceVocabulary(
  dataSource: DataSource,
  userId: number,
  source: PackedSourceEntries['source'] | 'frequency' | 'manual',
): Promise<MergedVocabularyProfile & { revision: number }> {
  if (source === 'frequency') {
    await dataSource.query(`UPDATE "User" SET frequency_bootstrap_rank = NULL WHERE id = $1`, [userId]);
  } else if (source === 'manual') {
    await clearManualMarks(dataSource, userId);
  } else {
    await dataSource.query(`DELETE FROM "UserVocabularySource" WHERE user_id = $1 AND source = $2`, [userId, source]);
    if (source === 'anki') {
      await dataSource.query(`DELETE FROM "AnkiSyncConfig" WHERE user_id = $1`, [userId]);
      await dataSource.query(`DELETE FROM "UserVocabularyUnmatched" WHERE user_id = $1 AND source = 'anki'`, [userId]);
    }
  }
  return recomputeUserVocabulary(dataSource, userId);
}

async function loadUserMergeInput(dataSource: DataSource, userId: number) {
  const [wordSetsMap, userRows, markRows, sourceRows, subRows] = await Promise.all([
    loadWordSetsMap(dataSource),
    dataSource.query(`SELECT frequency_bootstrap_rank FROM "User" WHERE id = $1`, [userId]) as Promise<
      Array<{ frequency_bootstrap_rank: number | null }>
    >,
    dataSource.query(
      `SELECT word_id, state, EXTRACT(EPOCH FROM updated_at) * 1000 AS updated_ms
         FROM "UserVocabularyMark" WHERE user_id = $1`,
      [userId],
    ) as Promise<Array<{ word_id: number; state: VocabStateCode; updated_ms: string }>>,
    dataSource.query(
      `SELECT source, word_ids, states, observed_at, lapses, is_leech, card_count, suspended_count, note_ids FROM "UserVocabularySource" WHERE user_id = $1`,
      [userId],
    ) as Promise<
      Array<{
        source: PackedSourceEntries['source'];
        word_ids: number[];
        states: VocabStateCode[];
        observed_at: string[];
        lapses?: number[];
        is_leech?: boolean[];
        card_count?: number[];
        suspended_count?: number[];
        note_ids?: string[];
      }>
    >,
    dataSource.query(`SELECT set_id, state FROM "UserWordSet" WHERE user_id = $1`, [userId]) as Promise<
      Array<{ set_id: number; state: WordSetStateCode }>
    >,
  ]);

  let bootstrapWordIds: number[] = [];
  const rank = userRows[0]?.frequency_bootstrap_rank;
  if (rank && rank > 0) {
    const bootRows: Array<{ word_id: number }> = await dataSource.query(
      `SELECT f.word_id
         FROM dict.frequency f
         JOIN dict.word w ON w.id = f.word_id
        WHERE w.source = 'jmdict' AND w.active = true AND f.rank <= $1`,
      [rank],
    );
    bootstrapWordIds = bootRows.map((r) => r.word_id);
  }

  const marks: ManualMarkEntry[] = markRows.map((r) => ({
    wordId: r.word_id,
    state: r.state,
    updatedAtMs: Math.round(Number(r.updated_ms)),
  }));

  const sources: PackedSourceEntries[] = sourceRows.map((r) => ({
    source: r.source,
    wordIds: r.word_ids ?? [],
    states: r.states ?? [],
    observedAt: (r.observed_at ?? []).map((v) => Number(v)),
    lapses: r.lapses ?? [],
    isLeech: r.is_leech ?? [],
    cardCount: r.card_count ?? [],
    suspendedCount: r.suspended_count ?? [],
    noteIds: (r.note_ids ?? []).map((v) => Number(v)),
  }));

  const wordSets: SubscribedWordSetInput[] = [];
  for (const sub of subRows) {
    const ws = wordSetsMap.get(sub.set_id);
    if (!ws) continue;
    wordSets.push({
      setId: ws.id,
      slug: ws.slug,
      name: ws.name,
      state: sub.state,
      wordIds: ws.wordIds,
    });
  }

  return { marks, sources, wordSets, bootstrapWordIds };
}

/**
 * Loads the full effective vocabulary map (`wordId -> { state, source, observedAtMs, wordSetSlug }`)
 * for `/user/vocabulary` export.
 */
export async function loadUserEffectiveVocabulary(dataSource: DataSource, userId: number) {
  const input = await loadUserMergeInput(dataSource, userId);
  return resolveEffectiveVocabulary(input);
}

/**
 * Loads the detailed effective vocabulary map with all contributing sources per word
 * for `/user/vocabulary` browsing.
 */
export async function loadUserDetailedVocabulary(dataSource: DataSource, userId: number) {
  const [input, leeches] = await Promise.all([loadUserMergeInput(dataSource, userId), leechesOf(dataSource, userId)]);
  const sources = input.sources.map((entries) =>
    entries.source === 'nadeshiko'
      ? {
          ...entries,
          lapses: entries.wordIds.map((id, i) => leeches.get(id) ?? entries.lapses?.[i] ?? 0),
          isLeech: entries.wordIds.map((id) => leeches.has(id)),
        }
      : entries,
  );
  return resolveEffectiveVocabularyDetailed({ ...input, sources });
}
