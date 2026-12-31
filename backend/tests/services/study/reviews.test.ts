import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { User } from '@app/models';
import { actOnCards } from '@app/services/study/actions';
import { addCards, loadCardsByKey, scheduleOfRow } from '@app/services/study/cards';
import {
  loadRules,
  MAX_CARD_ANSWERS,
  rebuildCards,
  saveReviews,
  undoReview,
  undoReviews,
} from '@app/services/study/reviews';
import { updateStudySettings } from '@app/services/study/settings';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { DAY, failed, KAO, keyOf, knew, MINUTE, NOMU, seedWords, TABERU } from '../../helpers/studyFixtures';

setupTestSuite();

let reader: User;
let other: User;
let now: number;

const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);

const cardOf = async (key: string) => {
  const [wordId, reading] = key.split(':');
  const rows = await TestDataSource.query(
    `SELECT state, reps, lapses, interval_days, due_at, last_review_at, stability FROM "StudyCard"
      WHERE user_id = $1 AND word_id = $2 AND reading = $3`,
    [reader.id, Number(wordId), reading],
  );
  return rows[0];
};
const reviewCount = async () =>
  (await TestDataSource.query(`SELECT count(*)::int AS n FROM "StudyReview" WHERE user_id = $1`, [reader.id]))[0].n;

beforeEach(async () => {
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO]);
  now = Date.now();
});

describe('saving answers', () => {
  it('creates the card of a word answered straight from a list', async () => {
    const { results, vocabularyChanged } = await save(knew(TABERU, now));

    expect(results[0]).toMatchObject({ key: keyOf(TABERU), status: 'saved' });
    expect(results[0]?.schedule).toMatchObject({ state: 'review', reps: 1, lapses: 0 });
    expect(vocabularyChanged).toBe(true);
    expect(await cardOf(keyOf(TABERU))).toMatchObject({ state: 2, reps: 1, lapses: 0 });
  });

  it('counts an answer once, however many times it is sent', async () => {
    const answer = knew(TABERU, now);

    const first = await save(answer);
    const twice = await save(answer, answer);

    expect(twice.results.map((result) => result.status)).toEqual(['duplicate', 'duplicate']);
    expect(twice.results[0]?.schedule).toEqual(first.results[0]?.schedule);
    expect(twice.vocabularyChanged).toBe(false);
    expect(await reviewCount()).toBe(1);
    expect((await cardOf(keyOf(TABERU))).reps).toBe(1);
  });

  it('keeps the two memories of FSRS-7, and gives the same card on time, late and with an answer taken back', async () => {
    const memoryOf = async () =>
      (
        await TestDataSource.query(
          `SELECT stability, difficulty, stability_slow, stability_fast FROM "StudyCard" WHERE user_id = $1`,
          [reader.id],
        )
      )[0];
    await updateStudySettings(TestDataSource, reader.id, { options: { fsrs: 7 } });
    const history = [
      knew(TABERU, now - 30 * DAY),
      failed(TABERU, now - 20 * DAY),
      knew(TABERU, now - 20 * DAY + 11 * MINUTE),
      knew(TABERU, now - 5 * DAY),
    ];
    let told: unknown;
    for (const answer of history) told = (await save(answer)).results[0]?.schedule;
    const row = (await loadCardsByKey(TestDataSource, reader.id, [keyOf(TABERU)])).get(keyOf(TABERU));
    expect(row && scheduleOfRow(row)).toEqual(told);
    const inOrder = await memoryOf();
    expect(inOrder.stability_slow).toBeGreaterThan(0);
    expect(inOrder.stability_fast).toBeGreaterThan(0);
    // The days until recall falls to 90% come out of both, and are neither.
    expect(inOrder.stability).not.toBeCloseTo(inOrder.stability_slow, 2);

    const last = knew(TABERU, now);
    await save(last);
    expect(await memoryOf()).not.toEqual(inOrder);
    await undoReview(TestDataSource, reader.id, last.clientId);
    expect(await memoryOf()).toEqual(inOrder);
  });

  it('goes on from what FSRS-6 knew of a card, and back', async () => {
    await save(knew(TABERU, now - 30 * DAY), knew(TABERU, now - 28 * DAY), knew(TABERU, now - 20 * DAY));
    const answerWith = async (fsrs: 6 | 7, daysAgo: number) => {
      await updateStudySettings(TestDataSource, reader.id, { options: { fsrs } });
      return (await save(knew(TABERU, now - daysAgo * DAY))).results[0]?.schedule;
    };
    const before = (await cardOf(keyOf(TABERU))).interval_days;
    const seven = await answerWith(7, 6);
    expect(seven?.traces).toMatchObject({ slow: expect.any(Number), fast: expect.any(Number) });
    expect(seven?.intervalDays).toBeGreaterThan(before);
    const six = await answerWith(6, 0);
    expect(six).not.toHaveProperty('traces.slow');
    expect(six?.stability).toBeGreaterThan(seven?.stability ?? 0);
  });

  it('counts an answer once when the same request carries it twice', async () => {
    const answer = knew(TABERU, now);

    await save(answer, { ...answer });

    expect(await reviewCount()).toBe(1);
  });

  it('gives the same card whatever order the answers arrive in', async () => {
    const history = [
      knew(TABERU, now - 30 * DAY),
      failed(TABERU, now - 20 * DAY),
      knew(TABERU, now - 20 * DAY + 11 * MINUTE),
      knew(TABERU, now - 5 * DAY),
    ];
    await save(...history);
    const inOrder = await cardOf(keyOf(TABERU));

    const [a, b, c, d] = history;
    for (const answer of [d, b, a, c]) {
      if (answer) await saveReviews(TestDataSource, other.id, [answer]);
    }
    const [shuffled] = await TestDataSource.query(
      `SELECT state, reps, lapses, stability FROM "StudyCard" WHERE user_id = $1`,
      [other.id],
    );

    expect(shuffled).toMatchObject({ state: inOrder.state, reps: 4, lapses: 1 });
    expect(shuffled.stability).toBeCloseTo(inOrder.stability, 6);
  });

  it('puts an answer from a device that was offline before the ones already saved', async () => {
    await save(knew(TABERU, now - 10 * DAY));
    await save(knew(TABERU, now - DAY));

    const { results } = await save(failed(TABERU, now - 5 * DAY));

    expect(results[0]).toMatchObject({ status: 'saved', schedule: { reps: 3, lapses: 1 } });
    expect(results[0]?.schedule?.lastReviewAt).toBe(now - DAY);
  });

  it('counts a word as new once, on the day of its oldest answer', async () => {
    await save(knew(TABERU, now));
    await save(knew(TABERU, now - 2 * DAY));

    const rows = await TestDataSource.query(
      `SELECT state_before FROM "StudyReview" WHERE user_id = $1 ORDER BY reviewed_at`,
      [reader.id],
    );
    expect(rows).toEqual([{ state_before: 0 }, { state_before: 2 }]);
  });

  it('does not let a clock that runs ahead push a card into the future', async () => {
    const { results } = await save(knew(TABERU, now + 400 * DAY));

    expect(results[0]?.schedule?.lastReviewAt).toBeLessThanOrEqual(Date.now());
  });

  it('keeps the good answers of a batch that also names a word that does not exist', async () => {
    const { results } = await save(knew(TABERU, now), knew({ id: 999_999_999, kana: ['ない'] }, now));

    expect(results.map((result) => result.status)).toEqual(['saved', 'unknown']);
    expect(await reviewCount()).toBe(1);
  });

  it('does not make a card under a reading the dictionary does not give the word', async () => {
    const { results } = await save(knew(TABERU, now, { key: `${TABERU.id}:くう:reading` }));

    expect(results[0]?.status).toBe('unknown');
    expect(await reviewCount()).toBe(0);
  });

  it('says nothing changed for the vocabulary while a word stays in the same state', async () => {
    await save(knew(TABERU, now - DAY));

    expect((await save(knew(TABERU, now))).vocabularyChanged).toBe(false);
  });

  it('stops at more answers for one card than any reader gives, and takes the rest of the batch', async () => {
    await save(knew(TABERU, now - 5 * DAY));
    await TestDataSource.query(
      `INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, rating, interval, state_before)
       SELECT $1, gen_random_uuid(), (SELECT id FROM "StudyCard" WHERE user_id = $1), $2::timestamptz + n * interval '1 second',
              3, 2, 2 FROM generate_series(1, $3) n`,
      [reader.id, new Date(now - 4 * DAY).toISOString(), MAX_CARD_ANSWERS - 2],
    );

    const { results } = await save(knew(TABERU, now - 2000), knew(TABERU, now - 1000), knew(NOMU, now));

    expect(results.map((result) => result.status)).toEqual(['saved', 'unknown', 'saved']);
    expect(await reviewCount()).toBe(MAX_CARD_ANSWERS + 1);
  });

  it('lets other requests in between one card and the next while it plays their histories again', async () => {
    const { results } = await save(knew(TABERU, now), knew(NOMU, now), knew(KAO, now));
    const cards = await loadCardsByKey(
      TestDataSource,
      reader.id,
      results.map((result) => result.key),
    );
    const rules = await loadRules(TestDataSource, reader.id);
    let turns = 0;
    const count = () => {
      turns++;
      waiting = setImmediate(count);
    };
    let waiting = setImmediate(count);

    await rebuildCards({ query: async () => [] as never }, reader.id, [...cards.values()], rules);

    clearImmediate(waiting);
    expect(turns).toBeGreaterThanOrEqual(3);
  });

  it('keeps the answers of each reader apart', async () => {
    const answer = knew(TABERU, now);
    await save(answer);

    const { results } = await saveReviews(TestDataSource, other.id, [answer]);

    expect(results[0]?.status).toBe('saved');
    expect(results[0]?.schedule?.reps).toBe(1);
  });
});

describe('taking an answer back', () => {
  it('returns the card to where it was, and only once', async () => {
    await save(knew(TABERU, now - 4 * DAY));
    const before = await cardOf(keyOf(TABERU));
    const wrong = failed(TABERU, now);
    await save(wrong);

    const undone = await undoReview(TestDataSource, reader.id, wrong.clientId);

    expect(undone).toMatchObject({ key: keyOf(TABERU), schedule: { reps: 1, lapses: 0, state: 'review' } });
    expect(await cardOf(keyOf(TABERU))).toEqual(before);
    expect(await undoReview(TestDataSource, reader.id, wrong.clientId)).toBeNull();
  });

  it('leaves the word as new when it was its only answer', async () => {
    const answer = knew(TABERU, now);
    await save(answer);

    const undone = await undoReview(TestDataSource, reader.id, answer.clientId);

    expect(undone?.schedule).toMatchObject({ state: 'new', reps: 0, stability: null });
  });

  it('does not bring a taken back answer again when its request is repeated', async () => {
    const answer = failed(TABERU, now);
    await save(answer);
    await undoReview(TestDataSource, reader.id, answer.clientId);

    const { results } = await save(answer);

    expect(results[0]).toMatchObject({ status: 'duplicate', schedule: { reps: 0 } });
  });

  it("does not touch another reader's answers", async () => {
    const answer = knew(TABERU, now);
    await save(answer);

    expect(await undoReview(TestDataSource, other.id, answer.clientId)).toBeNull();
    expect((await cardOf(keyOf(TABERU))).reps).toBe(1);
  });
});

describe('starting a card over', () => {
  it('leaves a mark in the history, so nothing brings the old memory back', async () => {
    await save(knew(TABERU, now - 40 * DAY), knew(TABERU, now - 20 * DAY));

    const { undo } = await actOnCards(TestDataSource, reader.id, 'restart', [keyOf(TABERU)]);
    expect(await cardOf(keyOf(TABERU))).toMatchObject({ state: 0, reps: 0, stability: null });

    // A late answer replays the whole history: the restart still counts.
    await save(knew(TABERU, now - 30 * DAY));
    expect(await cardOf(keyOf(TABERU))).toMatchObject({ state: 0, reps: 0 });

    await undoReview(TestDataSource, reader.id, undo[0] as string);
    expect(await cardOf(keyOf(TABERU))).toMatchObject({ state: 2, reps: 3 });
  });

  it('is undone for many cards at once, each back on its date, and for one card twice', async () => {
    const words = [TABERU, NOMU, KAO];
    const all = () => Promise.all(words.map((word) => cardOf(keyOf(word))));
    await save(...words.map((word) => knew(word, now - 20 * DAY)), failed(NOMU, now - 2 * DAY));
    const before = await all();

    const first = await actOnCards(TestDataSource, reader.id, 'restart', words.map(keyOf));
    const second = await actOnCards(TestDataSource, reader.id, 'restart', [keyOf(NOMU)]);
    const undone = await undoReviews(TestDataSource, reader.id, [...first.undo, ...second.undo]);

    expect(undone.map((card) => card.key).sort()).toEqual(words.map(keyOf).sort());
    expect(await all()).toEqual(before);
    expect(await undoReviews(TestDataSource, reader.id, first.undo)).toEqual([]);
  });

  it('is written once, so asking again after a lost answer leaves one to undo', async () => {
    await save(knew(TABERU, now - 20 * DAY));
    const before = await cardOf(keyOf(TABERU));
    const restart = () => actOnCards(TestDataSource, reader.id, 'restart', [keyOf(TABERU)]);

    const { undo } = await restart();
    expect(await restart()).toMatchObject({ cards: 1, undo: [] });
    await undoReviews(TestDataSource, reader.id, undo);

    expect(await cardOf(keyOf(TABERU))).toEqual(before);
  });

  it('is undone by the id that its page gave it, which did not wait for the reply', async () => {
    await save(knew(TABERU, now - 20 * DAY));
    const before = await cardOf(keyOf(TABERU));
    const undoneBy = randomUUID();

    const { undo } = await actOnCards(TestDataSource, reader.id, 'restart', [keyOf(TABERU)], { undoneBy });
    expect(undo).toEqual([undoneBy]);
    await undoReview(TestDataSource, reader.id, undoneBy);

    expect(await cardOf(keyOf(TABERU))).toEqual(before);
  });
});

describe('dates already given', () => {
  it('do not move when the settings change, not even after an undo', async () => {
    await save(knew(TABERU, now - 3 * DAY));
    const before = await cardOf(keyOf(TABERU));
    const wrong = failed(TABERU, now);
    await save(wrong);

    await updateStudySettings(TestDataSource, reader.id, { retention: 0.97 });
    await undoReview(TestDataSource, reader.id, wrong.clientId);

    expect((await cardOf(keyOf(TABERU))).due_at).toEqual(before.due_at);
  });

  it('puts several new intervals on different days when one is already busy', async () => {
    await save(...[TABERU, NOMU, KAO].map((word) => knew(word, now - 60 * DAY)));
    await save(...[TABERU, NOMU, KAO].map((word) => knew(word, now - 30 * DAY)));
    const { results } = await save(...[TABERU, NOMU, KAO].map((word) => knew(word, now)));

    const days = new Set(results.map((result) => result.schedule?.dueAt));
    expect(days.size).toBeGreaterThan(1);
  });
});

describe('a card the reader removed', () => {
  it('stays removed when an old answer arrives late', async () => {
    await addCards(TestDataSource, reader.id, [{ wordId: TABERU.id, reading: 'たべる', origin: 'word' }]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(TABERU)]);

    await save(knew(TABERU, now - DAY));

    const [row] = await TestDataSource.query(`SELECT removed_at, reps FROM "StudyCard" WHERE user_id = $1`, [
      reader.id,
    ]);
    expect(row.removed_at).not.toBeNull();
    expect(row.reps).toBe(1);
  });
});
