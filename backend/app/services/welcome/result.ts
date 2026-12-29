import type { DataSource, EntityManager } from 'typeorm';
import type { StartLevel } from '@brigadasos/nadeshiko-shared/startLevels';
import { studyCardKey } from '@brigadasos/nadeshiko-shared/study';
import type {
  WelcomeAnswer,
  WelcomeKnown,
  WelcomeResult,
  WelcomeScene,
  WelcomeUndo,
} from '@brigadasos/nadeshiko-shared/welcomeApi';
import { estimateKnown, listsKnown, sentencesFollowed } from '@brigadasos/nadeshiko-shared/wordTest';
import { logger } from '@config/log';
import type { User } from '@app/models';
import { changeStudy } from '@app/services/study/db';
import { pickScenes } from '@app/services/study/scenes';
import { getCachedUserVocabulary, recomputeUserVocabulary } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { loadWordSetsMap } from '@app/services/vocabulary/wordSets';
import { WORD_POOL } from './pool';
import { inLanguage, lineOf, suitsAnybody } from './words';

/**
 * What the word test changes in the reader's vocabulary. It is written where they would have written it themselves: the
 * most common words, the JLPT lists and a mark on each word where the answer says otherwise. So they see it and change it
 * in their vocabulary, and it can be put back exactly as it was.
 */

const POOL_IDS: ReadonlySet<number> = new Set(WORD_POOL.map(({ id }) => id));
const SCENES_SHOWN = 3;
/** Words whose scenes are looked at to find those. */
const WORDS_LOOKED_AT = 12;
const SCENES_READ = 4;

/** The lists of ours that have these names, with their words. */
async function listsNamed(dataSource: DataSource, slugs: readonly string[]) {
  return [...(await loadWordSetsMap(dataSource)).values()].filter(({ slug }) => slugs.includes(slug));
}

async function putBack(
  dataSource: DataSource,
  db: EntityManager,
  userId: number,
  { at, rank, lists, marked, turned }: WelcomeUndo,
): Promise<void> {
  const sets = await listsNamed(dataSource, lists);
  // Only what is still as the test left it: whatever the reader has changed since is theirs.
  await db.query(`UPDATE "User" SET frequency_bootstrap_rank = $2 WHERE id = $1 AND frequency_bootstrap_rank = $3`, [
    userId,
    rank.before,
    rank.after,
  ]);
  await db.query(
    `DELETE FROM "UserWordSet" WHERE user_id = $1 AND set_id = ANY($2::int[]) AND created_at = $3::timestamptz`,
    [userId, sets.map(({ id }) => id), at],
  );
  await db.query(
    `DELETE FROM "UserVocabularyMark"
      WHERE user_id = $1 AND word_id = ANY($2::int[]) AND updated_at = $3::timestamptz`,
    [userId, marked, at],
  );
  await db.query(
    `UPDATE "UserVocabularyMark" SET state = $4::smallint + $5::smallint - state, updated_at = now()
      WHERE user_id = $1 AND word_id = ANY($2::int[]) AND updated_at = $3::timestamptz AND state IN ($4, $5)`,
    [userId, turned, at, VOCAB_STATE.KNOWN, VOCAB_STATE.UNKNOWN],
  );
}

/** Saves what the test says they know, in place of what an earlier one said: `undo` is what that one answered. */
export async function saveWordTest(
  dataSource: DataSource,
  userId: number,
  level: StartLevel,
  answers: readonly WelcomeAnswer[],
  earlier?: WelcomeUndo,
): Promise<WelcomeKnown & { undo: WelcomeUndo }> {
  const asked = answers.filter(({ id }) => POOL_IDS.has(id));
  const rows: Array<{ word_id: number; rank: number }> = await dataSource.query(
    `SELECT word_id, rank FROM dict.frequency WHERE word_id = ANY($1::int[])`,
    [asked.map(({ id }) => id)],
  );
  const ranks = new Map(rows.map((row) => [row.word_id, Number(row.rank)]));
  const ranked = asked.flatMap((answer) => {
    const rank = ranks.get(answer.id);
    return rank ? [{ ...answer, rank }] : [];
  });
  const { rank: exact, bars, believed } = estimateKnown(level, ranked);
  const rank = Math.round(exact);
  const sets = await listsNamed(dataSource, listsKnown(level, rank));
  const counted = new Set(sets.flatMap(({ wordIds }) => wordIds));
  const marks = ranked
    .filter(({ madeUp, known }) => !madeUp && (believed || !known))
    .map(({ id, known, rank: at }) => ({
      id,
      state: known ? VOCAB_STATE.KNOWN : VOCAB_STATE.UNKNOWN,
      // The rank and the lists say the same of the others.
      needed: known !== (at <= rank || counted.has(id)),
    }));

  return changeStudy(dataSource, userId, async (db) => {
    if (earlier) await putBack(dataSource, db, userId, earlier);
    const [before]: Array<{ rank: number | null; at: string }> = await db.query(
      `SELECT frequency_bootstrap_rank AS rank,
              to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
         FROM "User" WHERE id = $1`,
      [userId],
    );
    const at = before?.at ?? new Date().toISOString();
    await db.query(`UPDATE "User" SET frequency_bootstrap_rank = $2 WHERE id = $1`, [userId, rank]);
    const added: Array<{ set_id: number }> = await db.query(
      `INSERT INTO "UserWordSet" (user_id, set_id, state, created_at)
       SELECT $1, id, $3, $4::timestamptz FROM unnest($2::int[]) AS id
       ON CONFLICT (user_id, set_id) DO NOTHING
       RETURNING set_id`,
      [userId, sets.map(({ id }) => id), VOCAB_STATE.KNOWN, at],
    );
    // What they say now goes before what they had said. A word they have in a deck, or one they study or do not want to
    // see, stays as it was.
    const written: Array<{ word_id: number; turned: boolean }> = await db.query(
      `INSERT INTO "UserVocabularyMark" AS mark (user_id, word_id, state, updated_at)
       SELECT $1, word.id, word.state, $5::timestamptz
         FROM unnest($2::int[], $3::smallint[], $4::boolean[]) AS word(id, state, needed)
        WHERE (word.needed OR EXISTS (
                SELECT 1 FROM "UserVocabularyMark" m WHERE m.user_id = $1 AND m.word_id = word.id))
          AND NOT EXISTS (
                SELECT 1 FROM "UserVocabularySource" s WHERE s.user_id = $1 AND word.id = ANY(s.word_ids))
       ON CONFLICT (user_id, word_id) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at
        WHERE mark.state <> EXCLUDED.state AND mark.state IN ($6, $7)
       RETURNING word_id, xmax <> 0 AS turned`,
      [
        userId,
        marks.map(({ id }) => id),
        marks.map(({ state }) => state),
        marks.map(({ needed }) => needed),
        at,
        VOCAB_STATE.KNOWN,
        VOCAB_STATE.UNKNOWN,
      ],
    );
    const { knownCount } = await recomputeUserVocabulary(db, userId);
    const addedIds = new Set(added.map((row) => row.set_id));
    return {
      known: knownCount,
      bars,
      undo: {
        at,
        rank: { before: before?.rank ?? null, after: rank },
        lists: sets.filter(({ id }) => addedIds.has(id)).map(({ slug }) => slug),
        marked: written.filter((row) => !row.turned).map((row) => row.word_id),
        turned: written.filter((row) => row.turned).map((row) => row.word_id),
      },
    };
  });
}

/** Puts the vocabulary back as it was before the test. */
export async function undoWordTest(dataSource: DataSource, userId: number, undo: WelcomeUndo): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    await putBack(dataSource, db, userId, undo);
    await recomputeUserVocabulary(db, userId);
  });
}

/** Keeps that they start from nothing, so that nobody asks it again. What an earlier test said goes, and a level that they
 * have said somewhere else stays. */
export async function saveZero(dataSource: DataSource, userId: number, earlier?: WelcomeUndo): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    if (earlier) await putBack(dataSource, db, userId, earlier);
    await db.query(
      `UPDATE "User" SET frequency_bootstrap_rank = 0 WHERE id = $1 AND frequency_bootstrap_rank IS NULL`,
      [userId],
    );
    await recomputeUserVocabulary(db, userId);
  });
}

/** The ranks that each bar stands for: up to this one, from the one before. */
const BANDS = [500, 1_000, 2_000, 3_500, 6_000, 10_000];

/** What somebody knows without a test: because they brought their words, or after taking back what the test said. */
export async function wordsKnown(dataSource: DataSource, userId: number): Promise<WelcomeKnown> {
  const rows: Array<{ band: number; known: number; total: number }> = await dataSource.query(
    `SELECT width_bucket(f.rank - 1, $2::int[]) AS band,
            count(*) FILTER (WHERE f.word_id = ANY(v.known_ids))::int AS known, count(*)::int AS total
       FROM dict.frequency f
       JOIN dict.word w ON w.id = f.word_id AND w.source = 'jmdict' AND w.active
       JOIN "UserVocabulary" v ON v.user_id = $1
      WHERE f.rank <= $3
      GROUP BY 1`,
    [userId, BANDS, BANDS.at(-1)],
  );
  const [vocabulary]: Array<{ known: number }> = await dataSource.query(
    `SELECT known_count AS known FROM "UserVocabulary" WHERE user_id = $1`,
    [userId],
  );
  const shares = new Map(rows.map(({ band, known, total }) => [band, known / total]));
  return { known: vocabulary?.known ?? 0, bars: BANDS.map((_, band) => shares.get(band) ?? 0) };
}

/** Scenes with every word known, of the hardest words they know and from different shows. */
async function scenesFollowed(
  dataSource: DataSource,
  user: Pick<User, 'id' | 'preferences'>,
  answers: readonly WelcomeAnswer[],
  locale: 'en' | 'es',
): Promise<WelcomeScene[]> {
  const [current]: Array<{ revision: number }> = await dataSource.query(
    `SELECT vocabulary_revision AS revision FROM "User" WHERE id = $1`,
    [user.id],
  );
  const vocabulary = await getCachedUserVocabulary(dataSource, user.id, current?.revision ?? 0);
  const ranks: Array<{ id: number }> = await dataSource.query(
    `SELECT word_id AS id FROM dict.frequency WHERE word_id = ANY($1::int[]) ORDER BY rank DESC`,
    [[...POOL_IDS].filter((id) => vocabulary.knownSet.has(id))],
  );
  // Those of the test come last: they have just seen a scene of each.
  const seen = new Set(answers.map(({ id }) => id));
  const words = [...ranks.filter(({ id }) => !seen.has(id)), ...ranks.filter(({ id }) => seen.has(id))]
    .slice(0, WORDS_LOOKED_AT)
    .flatMap(({ id }) => WORD_POOL.find((word) => word.id === id) ?? []);
  const found = await pickScenes(
    dataSource,
    words.map(({ id, reading }) => ({
      key: studyCardKey(id, reading),
      wordId: id,
      seed: current?.revision ?? 0,
      count: SCENES_READ,
    })),
    { user, vocabulary, familiar: new Set() },
  );
  const lines = [...found.values()].flatMap((scenes) =>
    scenes.filter((scene) => scene.unknown === 0 && suitsAnybody(scene)).flatMap((scene) => lineOf(scene) ?? []),
  );
  const shown: typeof lines = [];
  for (const line of lines) {
    if (shown.length < SCENES_SHOWN && !shown.some(({ show }) => show === line.show)) shown.push(line);
  }
  for (const line of lines) if (shown.length < SCENES_SHOWN && !shown.includes(line)) shown.push(line);
  return shown.map((line) => inLanguage(line, locale));
}

/** What the page tells them after the test, or after bringing their words. */
export async function welcomeResult(
  dataSource: DataSource,
  user: Pick<User, 'id' | 'preferences'>,
  { known, bars, undo }: WelcomeKnown & { undo?: WelcomeUndo },
  answers: readonly WelcomeAnswer[],
  locale: 'en' | 'es',
): Promise<WelcomeResult> {
  return {
    known,
    bars,
    sentences: sentencesFollowed(known),
    // The vocabulary is already committed. A failed illustration must not lose the undo action.
    scenes: await scenesFollowed(dataSource, user, answers, locale).catch((error: unknown) => {
      logger.warn({ err: error }, 'Could not illustrate the welcome result');
      return [];
    }),
    ...(undo ? { undo } : {}),
  };
}
