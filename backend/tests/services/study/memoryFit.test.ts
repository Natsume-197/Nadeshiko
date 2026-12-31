import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { CARD_COLUMNS, type StudyCardRow } from '@app/services/study/cards';
import { undoImport } from '@app/services/study/import/undo';
import { askForFit, betterWeights, fitReaders, loadMemory } from '@app/services/study/memoryFit';
import { loadRules, rebuildCards, saveReviews } from '@app/services/study/reviews';
import { loadStudySettings, updateStudySettings, type StudySettingsPatch } from '@app/services/study/settings';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import type { ImportedCard, ImportedReview } from '@brigadasos/nadeshiko-shared/studyImport';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  historiesOf,
  OTHER_MEMORY,
  saveReader,
  simulateReader,
  surpriseOf,
  TIME_ZONE,
} from '../../helpers/simulatedReader';
import { MINUTE } from '../../helpers/studyFixtures';
import { bringIn, lookupOf, manyWords, sendFile, storeWords } from './import/files';

const USUAL = usualWeights(6);
const USUAL_7 = usualWeights(7);

/** What readers do while the library is learning from them. */
const training = vi.hoisted(() => ({ meanwhile: async () => {} }));
vi.mock('@open-spaced-repetition/binding', async (importOriginal) => {
  const library = await importOriginal<typeof import('@open-spaced-repetition/binding')>();
  return {
    ...library,
    computeParameters: async (...args: Parameters<typeof library.computeParameters>) => {
      await training.meanwhile();
      return library.computeParameters(...args);
    },
  };
});
const onceWhileTraining = (action: () => Promise<unknown>) => {
  training.meanwhile = async () => {
    training.meanwhile = async () => {};
    await action();
  };
};

afterEach(() => {
  training.meanwhile = async () => {};
  vi.restoreAllMocks();
});

describe('weights learned from the answers of somebody', () => {
  const learnFrom = ({ answers }: ReturnType<typeof simulateReader>, used = USUAL) =>
    betterWeights(historiesOf(answers), used, 1);
  type Random = () => number;
  /** Somebody whose dates come from FSRS-6. */
  const withSix = (person: Parameters<typeof simulateReader>[0]) => simulateReader({ ...person, fsrs: 6 });

  it.each([1, 2, 3])('with a memory of their own foresee the answers they have not given yet (%i)', async (seed) => {
    const reader = withSix({ mind: OTHER_MEMORY, answers: 5500, seed });

    const weights = await learnFrom({ ...reader, answers: reader.answers.slice(0, 4000) });

    expect(weights).toHaveLength(21);
    expect(surpriseOf(USUAL, reader, 4000) - surpriseOf(weights ?? USUAL, reader, 4000)).toBeGreaterThan(0.02);
  });

  it('are of FSRS-7 for who uses it', async () => {
    const reader = simulateReader({ mind: OTHER_MEMORY, answers: 5500, seed: 2 });

    const weights = await learnFrom({ ...reader, answers: reader.answers.slice(0, 4000) }, USUAL_7);

    expect(weights).toHaveLength(34);
    expect(surpriseOf(USUAL_7, reader, 4000) - surpriseOf(weights ?? USUAL_7, reader, 4000)).toBeGreaterThan(0.02);
  });

  it.each([
    ['who remembers like most', { answers: 4000, mind: USUAL_7 }],
    ['with few answers', { answers: 150, mind: OTHER_MEMORY }],
    ['who answers at random', { answers: 4000, knows: (random: Random) => random() < 0.5 }],
    ['who fails one in five, whatever the word', { answers: 4000, knows: (random: Random) => random() < 0.8 }],
  ])('of FSRS-7 are not taken for somebody %s', async (_who, person) => {
    for (const seed of [1, 2, 3]) expect(await learnFrom(simulateReader({ ...person, seed }), USUAL_7)).toBeNull();
  });

  it('are not learned again while they still foresee their answers', async () => {
    const weights = await learnFrom(withSix({ mind: OTHER_MEMORY, answers: 4000 }));

    expect(await learnFrom(withSix({ mind: OTHER_MEMORY, answers: 5000 }), weights ?? [])).toBeNull();
  });

  it.each([
    ['who remembers like most', { answers: 4000 }],
    ['with few answers', { answers: 150, mind: OTHER_MEMORY }],
    ['who knows everything', { answers: 4000, knows: () => true }],
    ['who hardly ever fails', { answers: 4000, knows: (random: Random) => random() < 0.985 }],
    ['who answers at random', { answers: 4000, knows: (random: Random) => random() < 0.5 }],
    ['who fails one in five, whatever the word', { answers: 4000, knows: (random: Random) => random() < 0.8 }],
    [
      'who stopped reading and only says yes',
      { answers: 4000, knows: (r: Random, n: number) => n > 1500 || r() < 0.8 },
    ],
    ['who began to answer at random', { answers: 4000, knows: (r: Random, n: number) => r() < (n > 1500 ? 0.5 : 0.9) }],
  ])('are not taken for somebody %s', async (_who, person) => {
    for (const seed of [1, 2, 3]) expect(await learnFrom(withSix({ ...person, seed }))).toBeNull();
  });
});

describe('looking at readers', () => {
  setupTestSuite();

  const different = simulateReader({ mind: OTHER_MEMORY, answers: 4000, seed: 3 });
  let reader: User;
  let other: User;

  const look = () => fitReaders(TestDataSource, Date.now() + MINUTE);
  const settingsOf = ({ id }: User) => loadStudySettings(TestDataSource, id);
  const set = ({ id }: User, patch: StudySettingsPatch) => updateStudySettings(TestDataSource, id, patch);
  /** Works the memory of these cards out again from all their answers. */
  const rebuild = async ({ id }: User, cards: StudyCardRow[]) =>
    rebuildCards(TestDataSource, id, cards, await loadRules(TestDataSource, id));
  const cardsOf = ({ id }: User): Promise<StudyCardRow[]> =>
    TestDataSource.query(`SELECT ${CARD_COLUMNS} FROM "StudyCard" c WHERE user_id = $1 ORDER BY id`, [id]);
  /** What the weights say of each card, and everything else about it. */
  const memoryOf = (cards: StudyCardRow[]) =>
    cards.map(({ stability, difficulty, stability_slow, stability_fast }) => [
      stability,
      difficulty,
      stability_slow,
      stability_fast,
    ]);
  const withoutMemory = (cards: StudyCardRow[]) =>
    cards.map((card) => ({ ...card, stability: 0, difficulty: 0, stability_slow: 0, stability_fast: 0 }));
  const daysPass = (days: number) =>
    TestDataSource.query(`UPDATE "StudySettings" SET weights_checked_at = weights_checked_at - $1 * interval '1 day'`, [
      days,
    ]);

  beforeEach(async () => {
    ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
    await set(reader, { timeZone: TIME_ZONE });
    await set(other, { timeZone: TIME_ZONE });
    await daysPass(4);
  });

  it.each(['here', 'import'] as const)(
    'gives them weights of their own and moves no date (answers: %s)',
    async (from) => {
      await saveReader(reader.id, different, from);
      const before = await cardsOf(reader);

      await look();

      const settings = await settingsOf(reader);
      expect(settings).toMatchObject({ weightsFrom: 'fit', weightsReviews: 4000 });
      expect(settings.weights).toHaveLength(34);
      const after = await cardsOf(reader);
      expect(withoutMemory(after)).toEqual(withoutMemory(before));
      expect(after).not.toEqual(before);
      // It is the memory their answers give with those weights, the same as when one is taken back.
      await rebuild(reader, after);
      expect(memoryOf(await cardsOf(reader))).toEqual(memoryOf(after));
    },
  );

  it('works the memories out again for who changes to FSRS-6, moves no date, and gives them back their own on the way back', async () => {
    await saveReader(reader.id, simulateReader({ answers: 399 }));
    const before = await cardsOf(reader);
    await set(reader, { options: { fsrs: 6 } });

    await look();

    const after = await cardsOf(reader);
    expect(withoutMemory(after)).toEqual(withoutMemory(before));
    // The ones of the last day may not have been answered yet.
    const seenOf = (cards: StudyCardRow[]) => cards.filter((card) => card.reps > 0);
    const seen = seenOf(after);
    expect(seen.length).toBeGreaterThan(100);
    expect(seen.every((card) => (card.stability ?? 0) > 0 && card.stability_slow === null)).toBe(true);
    await rebuild(reader, after);
    expect(memoryOf(await cardsOf(reader))).toEqual(memoryOf(after));

    await set(reader, { options: { fsrs: 7 } });
    await look();
    expect(seenOf(await cardsOf(reader))).toEqual(seenOf(before));
  });

  it('gives weights of FSRS-6 to who chooses it', async () => {
    await saveReader(reader.id, simulateReader({ mind: OTHER_MEMORY, answers: 4000, seed: 2 }));
    await set(reader, { options: { fsrs: 6 } });

    await look();

    const settings = await settingsOf(reader);
    expect(settings).toMatchObject({ weightsFrom: 'fit', weightsReviews: 4000, options: { fsrs: 6 } });
    expect(settings.weights).toHaveLength(21);
  });

  it('comes at 400 answers, and again after three days and with a fifth more', async () => {
    await saveReader(reader.id, simulateReader({ answers: 399 }));
    const lookWith = async (more: number) => {
      await TestDataSource.query(
        `INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, interval, rating, state_before)
         SELECT $1, gen_random_uuid(), (SELECT min(id) FROM "StudyCard" WHERE user_id = $1), now(), 1, 3, 2
           FROM generate_series(1, $2::int)`,
        [reader.id, more],
      );
      await look();
      return (await settingsOf(reader)).weightsReviews;
    };
    expect(await lookWith(0)).toBe(0);
    expect(await lookWith(1)).toBe(400);
    expect(await lookWith(80)).toBe(400);
    await daysPass(4);
    expect(await lookWith(0)).toBe(480);
    await daysPass(4);
    expect(await lookWith(95)).toBe(480);
    expect(await lookWith(1)).toBe(576);
  });

  it.each<[string, StudySettingsPatch]>([
    ['typed their own weights', { weights: [...USUAL_7] }],
    ['turned it off', { options: { autoFit: false } }],
  ])('leaves alone somebody who %s', async (_what, patch) => {
    await saveReader(reader.id, different);
    const { weights, weightsFrom } = await set(reader, patch);
    const before = await cardsOf(reader);

    await look();

    expect(await settingsOf(reader)).toMatchObject({ weights, weightsFrom, weightsReviews: 0 });
    expect(await cardsOf(reader)).toEqual(before);
  });

  it('learns nothing from cards that came learned, without the answers from before', async () => {
    await saveReader(reader.id, different);
    await TestDataSource.query(
      `INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, interval, rating, state_before)
       SELECT $1, gen_random_uuid(), id, '2025-01-01', 30, 0, 0 FROM "StudyCard" WHERE user_id = $1`,
      [reader.id],
    );

    await look();

    expect(await settingsOf(reader)).toMatchObject({ weights: null, weightsReviews: 4000 });
  });

  it('replaces the weights of an import only with better ones', async () => {
    await saveReader(reader.id, different);
    await set(reader, { weights: OTHER_MEMORY, weightsFrom: 'import' });
    await saveReader(other.id, different);
    await set(other, { weights: [...USUAL], weightsFrom: 'import' });

    await look();

    expect(await settingsOf(reader)).toMatchObject({
      weights: OTHER_MEMORY,
      weightsFrom: 'import',
      weightsReviews: 4000,
    });
    expect(await settingsOf(other)).toMatchObject({ weightsFrom: 'fit', weightsReviews: 4000 });
  });

  it('keeps an answer given meanwhile', async () => {
    await saveReader(reader.id, different);
    const before = await cardsOf(reader);
    const answer = {
      clientId: randomUUID(),
      key: '1:よみ:reading',
      rating: 1 as const,
      durationMs: 0,
      segmentId: null,
    };
    let told = 0;
    onceWhileTraining(async () => {
      const { results } = await saveReviews(TestDataSource, reader.id, [{ ...answer, reviewedAt: Date.now() }]);
      told = results[0]?.schedule?.dueAt ?? 0;
    });

    await look();

    expect((await settingsOf(reader)).weightsFrom).toBe('fit');
    const after = await cardsOf(reader);
    expect(after[0]).toMatchObject({ state: 3, reps: (before[0]?.reps ?? 0) + 1, due_at: new Date(told) });
    expect(withoutMemory(after.slice(1))).toEqual(withoutMemory(before.slice(1)));
    await rebuild(reader, after);
    expect(memoryOf(await cardsOf(reader))).toEqual(memoryOf(after));
  });

  it.each<[string, StudySettingsPatch]>([
    ['turned it off', { options: { autoFit: false } }],
    ['typed their own weights', { weights: [...USUAL] }],
    ['changed to FSRS-6', { options: { fsrs: 6 } }],
  ])('does not go over somebody who %s meanwhile', async (_what, patch) => {
    await saveReader(reader.id, different);
    onceWhileTraining(() => set(reader, patch));

    await look();

    const { weights, options } = await settingsOf(reader);
    expect(weights).toEqual(patch.weights ?? null);
    expect(options).toMatchObject(patch.options ?? {});
  });

  it('goes on with the next one when one fails, who gets another turn days later', async () => {
    await saveReader(reader.id, different);
    await saveReader(other.id, different);
    const origins = async () => [(await settingsOf(reader)).weightsFrom, (await settingsOf(other)).weightsFrom];
    onceWhileTraining(() => Promise.reject(new Error('the native code gave up')));

    await look();
    expect((await origins()).filter((origin) => origin === 'fit')).toHaveLength(1);
    await look();
    expect((await origins()).filter((origin) => origin === 'fit')).toHaveLength(1);

    await daysPass(4);
    await look();
    expect(await origins()).toEqual(['fit', 'fit']);
  });

  it('finishes what was cut off halfway', async () => {
    await saveReader(reader.id, different);
    const before = await cardsOf(reader);
    const transaction = TestDataSource.transaction.bind(TestDataSource);
    let left = 3;
    vi.spyOn(TestDataSource, 'transaction').mockImplementation((...args: Parameters<typeof transaction>) =>
      left-- > 0 ? transaction(...args) : Promise.reject(new Error('killed')),
    );
    await look();
    vi.restoreAllMocks();
    const settings = await settingsOf(reader);
    const half = await cardsOf(reader);
    expect(settings.weightsFrom).toBe('fit');
    expect(half.slice(0, 100)).not.toEqual(before.slice(0, 100));
    expect(half.slice(100)).toEqual(before.slice(100));

    await look();

    expect(await settingsOf(reader)).toEqual(settings);
    const after = await cardsOf(reader);
    expect(withoutMemory(after)).toEqual(withoutMemory(before));
    await rebuild(reader, after);
    expect(memoryOf(await cardsOf(reader))).toEqual(memoryOf(after));
  });

  it('gives the cards their usual memory back to somebody who goes back to the usual weights', async () => {
    await saveReader(reader.id, different);
    const before = await cardsOf(reader);
    await look();

    await set(reader, { weights: null, options: { autoFit: false } });
    await look();
    expect(await cardsOf(reader)).toEqual(before);

    // Turned on again, they do not have to wait for more answers.
    await set(reader, { options: { autoFit: true } });
    await daysPass(4);
    await look();
    expect((await settingsOf(reader)).weightsFrom).toBe('fit');
  });

  describe('when they ask for it', () => {
    const ask = ({ id }: User) => askForFit(TestDataSource, id);
    const isWaiting = async ({ id }: User) => (await loadMemory(TestDataSource, id)).asked;
    const byHand: StudySettingsPatch = { weights: [...USUAL_7], options: { autoFit: false } };

    it('comes at once, also to weights of their own hand that do not change by themselves', async () => {
      await saveReader(reader.id, different);
      await set(reader, byHand);
      await look();
      expect((await settingsOf(reader)).weightsFrom).toBe('hand');

      await daysPass(1);
      await ask(reader);
      expect(await loadMemory(TestDataSource, reader.id)).toEqual({ answers: 4000, asked: true });
      await look();

      const settings = await settingsOf(reader);
      expect(settings).toMatchObject({ weightsFrom: 'fit', weightsReviews: 4000, options: { autoFit: false } });
      // They came out of the last look.
      expect(settings.weightsLookedAt).toBe(settings.weightsAt);
      expect(await isWaiting(reader)).toBe(false);

      // The same answers have nothing better to say to whoever asks again.
      await ask(reader);
      await look();
      const again = await settingsOf(reader);
      expect(again).toEqual({ ...settings, weightsLookedAt: again.weightsLookedAt });
      expect(again.weightsLookedAt).toBeGreaterThan(settings.weightsAt ?? 0);
    });

    it('leaves the ones they have when there are none better, and says that it has looked', async () => {
      await saveReader(reader.id, different);
      const { weightsAt } = await set(reader, { ...byHand, weights: OTHER_MEMORY });

      await ask(reader);
      await look();

      const settings = await settingsOf(reader);
      expect(settings).toMatchObject({ weights: OTHER_MEMORY, weightsFrom: 'hand', weightsAt, weightsReviews: 4000 });
      expect(settings.weightsLookedAt).toBeGreaterThan(weightsAt ?? 0);
      expect(await isWaiting(reader)).toBe(false);
    });

    it('goes before whoever has not asked', async () => {
      await saveReader(reader.id, different);
      await saveReader(other.id, different);
      const [first, second] = reader.id < other.id ? [reader, other] : [other, reader];
      await ask(second);

      let gone: unknown;
      onceWhileTraining(async () => {
        gone = await Promise.all([first, second].map((one) => isLookedAt(one)));
      });
      await look();

      expect(gone).toEqual([false, true]);
      expect((await settingsOf(first)).weightsFrom).toBe('fit');
    });
    const isLookedAt = async ({ id }: User) => {
      const [row] = await TestDataSource.query(
        `SELECT weights_checked_at > now() - interval '1 minute' AS looked FROM "StudySettings" WHERE user_id = $1`,
        [id],
      );
      return row.looked;
    };

    it('has another turn with the FSRS they change to meanwhile', async () => {
      await saveReader(reader.id, simulateReader({ mind: OTHER_MEMORY, answers: 4000, seed: 2 }));
      await ask(reader);
      onceWhileTraining(() => set(reader, { options: { fsrs: 6 } }));

      await look();

      const settings = await settingsOf(reader);
      expect(settings).toMatchObject({ weightsFrom: 'fit', weightsReviews: 4000, options: { fsrs: 6 }, kept: {} });
      expect(await isWaiting(reader)).toBe(false);
    });

    /** They ask when this step begins: of a look, the first takes the new weights, and the next ones work out the memory
     * of the cards. */
    const askAtStep = (step: number) => {
      const transaction = TestDataSource.transaction.bind(TestDataSource);
      vi.spyOn(TestDataSource, 'transaction').mockImplementation(async (...args: Parameters<typeof transaction>) => {
        step -= 1;
        if (step === 0) await ask(reader);
        return transaction(...args);
      });
    };

    it('has another turn while their cards are worked out with the weights that have just come', async () => {
      await saveReader(reader.id, different);
      await ask(reader);
      askAtStep(2);

      await look();

      const { weightsFrom, weightsAt, weightsLookedAt } = await settingsOf(reader);
      expect(weightsFrom).toBe('fit');
      expect(weightsLookedAt).toBeGreaterThan(weightsAt ?? 0);
      expect(await isWaiting(reader)).toBe(false);
    });

    it('has its turn while their cards are worked out with the FSRS they have just chosen', async () => {
      await saveReader(reader.id, simulateReader({ mind: OTHER_MEMORY, answers: 4000, seed: 2 }));
      await set(reader, { options: { fsrs: 6, autoFit: false } });
      askAtStep(1);

      await look();

      expect(await settingsOf(reader)).toMatchObject({ weightsFrom: 'fit', weightsReviews: 4000 });
      expect(await isWaiting(reader)).toBe(false);
    });

    it('does not leave them waiting when it fails, nor tries again by itself', async () => {
      await saveReader(reader.id, different);
      await ask(reader);
      let times = 0;
      training.meanwhile = async () => {
        times += 1;
        throw new Error('the native code gave up');
      };

      await look();

      expect(times).toBe(1);
      expect(await isWaiting(reader)).toBe(false);
      expect(await settingsOf(reader)).toMatchObject({ weights: null, weightsReviews: 0, weightsLookedAt: null });
    });

    it('lets go of what nobody came for', async () => {
      await saveReader(reader.id, different);
      await set(reader, byHand);
      await look();
      await daysPass(1);
      await ask(reader);
      await TestDataSource.query(`UPDATE "StudySettings" SET fit_asked_at = fit_asked_at - interval '20 minutes'`);

      expect(await isWaiting(reader)).toBe(false);
      await look();
      expect((await settingsOf(reader)).weightsFrom).toBe('hand');
    });
  });

  it('comes as soon as an import ends, and lets go of what it learned when it is taken back', async () => {
    const words = manyWords(different.cards.length);
    await storeWords(words);
    const lookup = lookupOf(words);
    const file = different.cards.map(({ dueAt, intervalDays }, card): ImportedCard => {
      const { text: word = '', kana: reading } = words[card] ?? {};
      const reviews = different.answers
        .filter((answer) => answer.card === card)
        .map(({ at, rating, interval }): ImportedReview => [at, rating, 0, interval]);
      return { word, reading, state: 'review', dueAt, days: intervalDays, reviews };
    });
    await look();
    const id = await sendFile(reader.id, file, lookup);
    await bringIn(reader.id, id, lookup);

    await look();
    expect(await settingsOf(reader)).toMatchObject({ weightsFrom: 'fit', weightsReviews: 4000 });

    await undoImport(TestDataSource, reader.id, id);
    await look();
    expect(await settingsOf(reader)).toMatchObject({ weights: null, weightsFrom: null, weightsReviews: 0 });
  });

  it('leaves for the next hour whoever does not fit in this one', async () => {
    await saveReader(reader.id, different);

    await fitReaders(TestDataSource, Date.now() - 1);
    expect((await settingsOf(reader)).weights).toBeNull();

    await look();
    expect((await settingsOf(reader)).weightsFrom).toBe('fit');
  });
});
