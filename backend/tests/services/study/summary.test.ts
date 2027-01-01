import { beforeEach, describe, expect, it, vi } from 'vitest';
import { studyWeekday } from '@brigadasos/nadeshiko-shared/studyDay';
import type { StudySourceTarget } from '@brigadasos/nadeshiko-shared/studyApi';
import type { ImportedCard, ImportedReview } from '@brigadasos/nadeshiko-shared/studyImport';
import { estimateMinutes, USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import { ContentRating, Segment, type User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  KAO,
  keyOf,
  knew,
  NOMU,
  seedAnkiDeck,
  seedDeck,
  seedTitle,
  seedWords,
  TABERU,
  YABAI,
} from '../../helpers/studyFixtures';
import { bringIn, lookupOf, manyWords, sendFile, storeWords, type Word } from './import/files';

const { pickScenes, search } = vi.hoisted(() => ({ pickScenes: vi.fn(), search: vi.fn() }));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { getSegmentImageUrl } from '@lib/utils/storage';
import { actOnCards } from '@app/services/study/actions';
import { addCards } from '@app/services/study/cards';
import { addSources, updateDeck } from '@app/services/study/deckChanges';
import { studyGlance } from '@app/services/study/glance';
import { askForMoreWords } from '@app/services/study/moreWords';
import { saveReviews } from '@app/services/study/reviews';
import { loadStudySettings, updateStudySettings, type StudyOptions } from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { studyPace, studySummary } from '@app/services/study/summary';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

let reader: User;
let now: number;

const summary = async () => studySummary(TestDataSource, reader, await loadStudySettings(TestDataSource, reader.id));

beforeEach(async () => {
  search.mockReset().mockResolvedValue({ aggregations: {} });
  pickScenes.mockReset().mockResolvedValue(new Map());
  resetStudySourceCaches();
  resetWordSetCache();
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO]);
  now = Date.now();
});

/** What the home page says beside what waits. */
describe('the picture of the home page', () => {
  const picture = async () =>
    (await studyGlance(TestDataSource, reader, await loadStudySettings(TestDataSource, reader.id)))?.picture ?? null;
  const pictureOf = (segment: Segment | undefined) => (segment ? getSegmentImageUrl(segment) : null);

  it('is of the last scene they studied that anybody can see', async () => {
    const { segments } = await seedTitle(['ラーメンを食べる', '飲む', '顔を見せて']);
    const [first, second, rude] = segments.map(({ id }) => id);
    await Segment.update({ id: rude }, { contentRating: ContentRating.EXPLICIT });
    const seen = [
      { word: TABERU, segmentId: first },
      { word: NOMU, segmentId: second },
      { word: KAO, segmentId: rude },
    ];
    await saveReviews(
      TestDataSource,
      reader.id,
      seen.map(({ word, segmentId }, i) => knew(word, now - (9 - i) * 60_000, { segmentId })),
    );
    expect(await picture()).toBe(pictureOf(segments[1]));
  });

  it('is of a word they know from another app, or will meet, until they study one here', async () => {
    const { segments } = await seedTitle(['ラーメンを食べる']);
    pickScenes.mockImplementation(
      async (_db, requests: Array<{ key: string }>) =>
        new Map(requests.map(({ key }) => [key, segments.map(({ publicId }) => ({ segment: { publicId } }))])),
    );
    const askedFor = () =>
      pickScenes.mock.calls.map(([, requests]) => requests.map((one: { wordId: number }) => one.wordId));

    await seedDeck(reader.id, [{ kind: 'word_set', list: 'jlpt-n5' }]);
    expect(await picture()).toBe(pictureOf(segments[0]));
    await addCards(TestDataSource, reader.id, [{ wordId: KAO.id, reading: 'かお', origin: 'word' }]);
    await picture();
    await saveReviews(TestDataSource, reader.id, [knew(NOMU, now - 60_000)]);
    expect(await picture()).toBe(pictureOf(segments[0]));
    await picture();

    expect(askedFor()).toEqual([[NOMU.id, TABERU.id], [KAO.id], [NOMU.id, KAO.id]]);
  });

  it('is not there when no scene can be looked for, and the rest is', async () => {
    pickScenes.mockRejectedValue(new Error('search is down'));
    await saveReviews(TestDataSource, reader.id, [knew(NOMU, now - 60_000)]);
    expect(await picture()).toBeNull();
    expect(await summary()).toMatchObject({ cards: 1 });
  });
});

describe('the time a day takes', () => {
  it('is a sensible guess for someone with no history', async () => {
    const pace = await studyPace(TestDataSource, reader.id);

    expect(estimateMinutes(pace, 0, 0)).toBe(0);
    expect(estimateMinutes(pace, 1, 0)).toBe(1);
    expect(estimateMinutes(pace, 100, 10)).toBe(21);
  });

  it('follows how fast the reader really answers', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now - 90 * DAY)]);
    await TestDataSource.query(
      `INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, duration_ms, rating, state_before, origin)
       SELECT $1, gen_random_uuid(), (SELECT id FROM "StudyCard" WHERE user_id = $1), now() - n * interval '1 minute',
              3000, 3, 2, 0
         FROM generate_series(1, 180) n`,
      [reader.id],
    );

    const pace = await studyPace(TestDataSource, reader.id);

    expect(pace.review).toBeCloseTo(3.6, 5);
    expect(estimateMinutes(pace, 100, 0)).toBe(6);
  });
});

describe('someone who studied this morning in Anki and brings it', () => {
  it('is not given the day a second time', async () => {
    const today = now - 60_000;
    const words = manyWords(42);
    const [met, ...known] = words.slice(0, 30) as [Word, ...Word[]];
    const lookup = lookupOf(words);
    await storeWords(words);
    const { deck: deckId } = await seedDeck(reader.id, [], { name: 'Anki' });
    const saved = words
      .slice(30)
      .map((word) => ({ wordId: word.id, reading: word.kana, origin: 'word' as const, deckId }));
    await addCards(TestDataSource, reader.id, saved);
    const card = (word: Word, reviews: ImportedReview[]): ImportedCard => ({
      word: word.text,
      reading: word.kana,
      state: 'review',
      days: reviews.at(-1)?.[3] ?? 1,
      dueAt: today + (reviews.at(-1)?.[3] ?? 1) * DAY,
      reviews,
    });
    const cards = [
      // A new one, with its step ten minutes before, and the reviews of the day.
      card(met, [
        [today - 10 * 60_000, 3, 20_000, -600],
        [today, 3, 4_000, 1],
      ]),
      ...known.map((word) =>
        card(word, [
          [today - 12 * DAY, 3, 4_000, 12],
          [today, 3, 4_000, 30],
        ]),
      ),
    ];
    await bringIn(reader.id, await sendFile(reader.id, cards, lookup), lookup);

    // 31 answers, and room for nine more of the ten new words of a day.
    expect(await summary()).toMatchObject({
      today: { answers: 31, words: 30, seconds: 140 },
      counts: { due: 0, later: 0, newDone: 1, newLeft: 9 },
      saved: 12,
      behind: null,
    });
    // How fast they are is known from there too: 4 seconds a review, a little more while it leans on the guess.
    const pace = await studyPace(TestDataSource, reader.id);
    expect(pace.review).toBeCloseTo((29 * 4 + 20 * 9) / 49, 5);
  });
});

describe('the start page', () => {
  it('is empty for a new account', async () => {
    expect(await summary()).toEqual({
      // Days start at four in the morning.
      day: Math.floor((now - 4 * 3_600_000) / DAY),
      plus: false,
      counts: { due: 0, learning: 0, later: 0, canWait: 0, newLeft: 0, newDone: 0 },
      minutes: 0,
      pace: USUAL_PACE,
      behind: null,
      decks: [],
      known: 0,
      today: { answers: 0, words: 0, seconds: 0 },
      saved: 0,
      more: false,
      newWait: null,
      extraLeft: 0,
      since: null,
      tomorrow: { due: 0, fresh: 0 },
      ahead: 0,
      nextDueAt: null,
      cards: 0,
    });
  });

  it('counts the words saved by hand as pending, up to the daily limit', async () => {
    const { deck: deckId } = await seedDeck(reader.id);
    await addCards(TestDataSource, reader.id, [
      { wordId: TABERU.id, reading: 'たべる', origin: 'word', deckId },
      { wordId: NOMU.id, reading: 'のむ', origin: 'word', deckId },
    ]);

    expect(await summary()).toMatchObject({ counts: { due: 0, newLeft: 2 }, saved: 2, cards: 2, minutes: 1 });
  });

  describe('tomorrow', () => {
    let deckId: number;
    beforeEach(async () => {
      ({ deck: deckId } = await seedDeck(reader.id));
    });
    const save = (...words: Array<typeof TABERU>) =>
      addCards(
        TestDataSource,
        reader.id,
        words.map((word) => ({ wordId: word.id, reading: word.kana[0] ?? '', origin: 'word' as const, deckId })),
      );
    const answer = (...words: Array<typeof TABERU>) =>
      saveReviews(
        TestDataSource,
        reader.id,
        words.map((word) => knew(word, now, { deckId })),
      );
    const learnFrom = (...targets: StudySourceTarget[]) =>
      addSources(
        TestDataSource,
        reader.id,
        deckId,
        targets.map((target) => ({ target, options: null })),
      );
    const set = (newPerDay: number, options: Partial<StudyOptions> = {}) =>
      updateStudySettings(TestDataSource, reader.id, { newPerDay, options });

    it('has the saved words that do not fit in today', async () => {
      await set(1);
      await save(TABERU, NOMU, KAO);
      expect(await summary()).toMatchObject({ counts: { newLeft: 1 }, saved: 3, tomorrow: { due: 0, fresh: 1 } });

      await answer(TABERU);
      expect(await summary()).toMatchObject({ counts: { newLeft: 0 }, saved: 2, tomorrow: { due: 0, fresh: 1 } });

      // More than one a day, and what is left is all of it.
      await set(10);
      expect(await summary()).toMatchObject({ counts: { newLeft: 2 }, saved: 2, tomorrow: { due: 0, fresh: 0 } });
    });

    it('has words of the lists too, once each, without the ones of today', async () => {
      const { media } = await seedTitle(['食べる飲む顔']);
      search.mockImplementation(async (query: { query: { bool: { filter: object[] } } }) => {
        const ofTitle = query.query.bool.filter.some((filter) => JSON.stringify(filter).includes('mediaId'));
        const buckets = [TABERU, NOMU, KAO].map((word, i) => ({ key: word.id, doc_count: 30 - i }));
        return { aggregations: { words: { buckets: ofTitle ? buckets : [] } } };
      });
      await set(1);
      await save(KAO);
      await learnFrom({ kind: 'media', media: media.publicId }, { kind: 'episode', media: media.publicId, episode: 1 });
      expect(await summary()).toMatchObject({ counts: { newLeft: 1 }, saved: 1, tomorrow: { fresh: 1 } });

      await set(2);
      expect(await summary()).toMatchObject({ counts: { newLeft: 2 }, tomorrow: { fresh: 1 } });

      await set(3);
      expect(await summary()).toMatchObject({ counts: { newLeft: 3 }, tomorrow: { fresh: 0 } });
    });

    it('has only saved words when it is a day of rest, and today has them all when today is', async () => {
      const { media } = await seedTitle(['食べる飲む顔']);
      search.mockImplementation(async (query: { query: { bool: { filter: object[] } } }) => {
        const ofTitle = query.query.bool.filter.some((filter) => JSON.stringify(filter).includes('mediaId'));
        const buckets = [TABERU, NOMU].map((word, i) => ({ key: word.id, doc_count: 30 - i }));
        return { aggregations: { words: { buckets: ofTitle ? buckets : [] } } };
      });
      await learnFrom({ kind: 'media', media: media.publicId });
      const { day } = await summary();
      const restOn = (...days: number[]) => {
        const weekdayLoad = [1, 1, 1, 1, 1, 1, 1];
        for (const at of days) weekdayLoad[studyWeekday(at)] = 0;
        return { weekdayLoad };
      };

      await set(1, restOn(day));
      expect(await summary()).toMatchObject({ counts: { newLeft: 0 }, minutes: 0, tomorrow: { due: 0, fresh: 1 } });
      await set(1, restOn(day + 1));
      expect(await summary()).toMatchObject({ counts: { newLeft: 1 }, minutes: 1, tomorrow: { due: 0, fresh: 0 } });

      // The saved word goes first: today if today has room for one, or else tomorrow.
      await save(KAO);
      expect(await summary()).toMatchObject({ counts: { newLeft: 1 }, saved: 1, tomorrow: { fresh: 0 } });
      await answer(TABERU);
      expect(await summary()).toMatchObject({ counts: { newLeft: 0 }, saved: 1, tomorrow: { fresh: 1 } });

      await set(5, restOn(day, day + 1));
      expect(await summary()).toMatchObject({ counts: { newLeft: 1 }, saved: 1, tomorrow: { fresh: 0 } });
      // The saved one, and the only one that the list has left of the two that they ask for.
      await askForMoreWords(TestDataSource, reader, await loadStudySettings(TestDataSource, reader.id), 2);
      expect(await summary()).toMatchObject({ counts: { newLeft: 2 }, saved: 1, tomorrow: { fresh: 0 } });
    });

    it('has none when its reviews stop them', async () => {
      await set(1);
      await answer(TABERU, NOMU);
      await save(KAO);
      await TestDataSource.query(
        `UPDATE "StudyCard" SET due_at = now() + interval '1 day' WHERE user_id = $1 AND state = 2`,
        [reader.id],
      );
      expect(await summary()).toMatchObject({ tomorrow: { due: 2, fresh: 1 } });

      await set(1, { pauseNewAbove: 2 });
      expect(await summary()).toMatchObject({ tomorrow: { due: 2, fresh: 1 } });

      await set(1, { pauseNewAbove: 1 });
      expect(await summary()).toMatchObject({ tomorrow: { due: 2, fresh: 0 } });

      await set(1, { pauseNewAbove: 'day', maxReviews: 1 });
      expect(await summary()).toMatchObject({ tomorrow: { due: 1, fresh: 0 } });
      await set(1, { maxReviews: 2 });
      expect(await summary()).toMatchObject({ tomorrow: { due: 2, fresh: 1 } });
    });
  });

  it('counts a paused card as there, but never as coming back', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now), knew(NOMU, now)]);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(TABERU), keyOf(NOMU)]);

    expect(await summary()).toMatchObject({
      cards: 2,
      counts: { due: 0, later: 0 },
      nextDueAt: null,
      tomorrow: { due: 0 },
    });
  });

  it('says what was done today and when the next card comes', async () => {
    await saveReviews(TestDataSource, reader.id, [
      knew(TABERU, now - 1000, { durationMs: 40_000 }),
      knew(NOMU, now, { durationMs: 50_000 }),
    ]);

    const result = await summary();

    expect(result.today).toEqual({ answers: 2, words: 2, seconds: 90 });
    expect(result.nextDueAt).toBeGreaterThan(now);
    expect(result.counts).toMatchObject({ due: 0, newDone: 2 });
    expect(result.since).toBe(result.day);
  });

  it('offers more new words while the decks have them', async () => {
    const { media } = await seedTitle(['食べる飲む顔']);
    const buckets = [TABERU, NOMU, KAO].map((word, i) => ({ key: word.id, doc_count: 30 - i }));
    search.mockResolvedValue({ aggregations: { words: { buckets } } });
    const { deck: deckId } = await seedDeck(reader.id, [{ kind: 'media', media: media.publicId }]);
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 1 });
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now, { deckId })]);
    expect(await summary()).toMatchObject({ counts: { newLeft: 0 }, more: true });

    await saveReviews(TestDataSource, reader.id, [knew(NOMU, now, { deckId })]);
    expect(await summary()).toMatchObject({ counts: { newLeft: 0 }, more: true });
    await saveReviews(TestDataSource, reader.id, [knew(KAO, now, { deckId })]);
    expect(await summary()).toMatchObject({ more: false });
  });

  it('offers none of a deck with too many reviews', async () => {
    const { deck: deckId } = await seedDeck(reader.id, [], { settings: { pauseNewAbove: 1, newPerDay: 0 } });
    await saveReviews(TestDataSource, reader.id, [
      knew(TABERU, now - 9 * DAY, { deckId }),
      knew(NOMU, now - 9 * DAY, { deckId }),
    ]);
    await addCards(TestDataSource, reader.id, [{ wordId: KAO.id, reading: 'かお', origin: 'word', deckId }]);
    expect(await summary()).toMatchObject({ counts: { due: 2, newLeft: 0 }, more: false });
    await updateDeck(TestDataSource, reader.id, deckId, { own: {}, usual: ['pauseNewAbove'] });
    expect(await summary()).toMatchObject({ counts: { due: 2, newLeft: 0 }, more: true });
  });

  it('says what the new words of a deck wait for', async () => {
    await seedWords([YABAI]);
    const { deck: many } = await seedDeck(reader.id, [], { settings: { pauseNewAbove: 'day', maxReviews: 1 } });
    const { deck: few } = await seedDeck(reader.id, []);
    await saveReviews(TestDataSource, reader.id, [
      knew(TABERU, now - 9 * DAY, { deckId: many }),
      knew(NOMU, now - 9 * DAY, { deckId: many }),
    ]);
    // It has none to give.
    expect(await summary()).toMatchObject({ newWait: null });

    await addCards(TestDataSource, reader.id, [
      { wordId: KAO.id, reading: 'かお', origin: 'word', deckId: many },
      { wordId: YABAI.id, reading: 'やばい', origin: 'word', deckId: few },
    ]);
    expect(await summary()).toMatchObject({ counts: { due: 1, canWait: 1, newLeft: 1 }, newWait: 'day' });
    await updateDeck(TestDataSource, reader.id, many, { own: { newPerDay: 0 }, usual: [] });
    expect(await summary()).toMatchObject({ newWait: null });
    await updateDeck(TestDataSource, reader.id, many, { own: { maxReviews: 2 }, usual: ['newPerDay'] });
    expect(await summary()).toMatchObject({ counts: { newLeft: 2 }, newWait: null });
    await updateDeck(TestDataSource, reader.id, many, { own: { pauseNewAbove: 1 }, usual: [] });
    expect(await summary()).toMatchObject({ counts: { newLeft: 1 }, newWait: 'fewer' });

    await updateStudySettings(TestDataSource, reader.id, { options: { catchUp: { perDay: 1, since: 1 } } });
    expect(await summary()).toMatchObject({ newWait: 'day' });
  });

  it('has the decks, the last one made first, with what is in each', async () => {
    await seedAnkiDeck(reader.id, []);
    const { deck: deckId } = await seedDeck(reader.id, [], { name: 'Mine', settings: { newPerDay: 3 } });
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now - 90 * DAY, { deckId })]);
    await TestDataSource.query(`UPDATE "StudyCard" SET interval_days = 60 WHERE user_id = $1`, [reader.id]);
    await addCards(TestDataSource, reader.id, [{ wordId: NOMU.id, reading: 'のむ', origin: 'word', deckId }]);
    const nothing = { fresh: 0, learning: 0, due: 0, minutes: 0 };

    expect((await summary()).decks).toEqual([
      {
        id: deckId,
        name: 'Mine',
        today: { fresh: 1, learning: 0, due: 1, minutes: 1 },
        cards: 2,
        known: 1,
        anki: null,
        looks: false,
        more: false,
        settings: { newPerDay: 3 },
        sources: [],
      },
      {
        id: expect.any(Number),
        name: 'Mining',
        today: nothing,
        cards: 0,
        known: 0,
        anki: expect.any(Number),
        looks: false,
        more: false,
        settings: {},
        sources: [],
      },
    ]);
  });
});
