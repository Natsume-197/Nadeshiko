import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListenWords } from '@brigadasos/nadeshiko-shared/studyApi';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import {
  DAY,
  failed,
  KAO,
  keyOf,
  knew,
  MINUTE,
  NOMU,
  seedTitle,
  seedWords,
  type SeedWord,
  TABERU,
  YABAI,
} from '../../helpers/studyFixtures';

const { pickScenes } = vi.hoisted(() => ({ pickScenes: vi.fn() }));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));

import { actOnCards } from '@app/services/study/actions';
import { wordsToListen } from '@app/services/study/listen';
import { saveReviews } from '@app/services/study/reviews';
import type { SceneRequest } from '@app/services/study/scenes';
import { loadStudySettings, updateStudySettings } from '@app/services/study/settings';

setupTestSuite();

let reader: User;
let now: number;

const listen = async (words: ListenWords = 'today') =>
  wordsToListen(TestDataSource, reader, await loadStudySettings(TestDataSource, reader.id), words, 'en');
const heard = async (words?: ListenWords) => (await listen(words)).words.map((word) => word.key);
const asked = () => pickScenes.mock.calls.at(-1)?.[1] as SceneRequest[];
const scene = (publicId: string) => ({ segment: { publicId } });
const save = (...reviews: Parameters<typeof saveReviews>[2]) => saveReviews(TestDataSource, reader.id, reviews);

/** A card in review, last seen some days ago and due in some days. */
const settled = (word: SeedWord, seen: number, due: number, more: { lapses?: number; kind?: number } = {}) =>
  TestDataSource.query(
    `INSERT INTO "StudyCard" (user_id, word_id, reading, kind, state, stability, difficulty, due_at, last_review_at,
                              interval_days, reps, lapses, added_from)
     VALUES ($1, $2, $3, $4, 2, 10, 5, $5, $6, $7, 9, $8, 'word')`,
    [
      reader.id,
      word.id,
      word.kana[0],
      more.kind ?? 0,
      new Date(now + due * DAY).toISOString(),
      new Date(now - seen * DAY).toISOString(),
      seen + due,
      more.lapses ?? 0,
    ],
  );

beforeEach(async () => {
  pickScenes
    .mockReset()
    .mockImplementation(async (_, requests: SceneRequest[]) => new Map(requests.map(({ key }) => [key, [scene(key)]])));
  reader = (await seedCoreFixtures()).users.regular;
  await seedWords([TABERU, NOMU, KAO, YABAI]);
  now = Date.now();
  // The day began an hour ago, whatever time the tests run at.
  await updateStudySettings(TestDataSource, reader.id, {
    timeZone: 'UTC',
    dayStartHour: (new Date(now).getUTCHours() + 23) % 24,
  });
});

describe("today's words", () => {
  it('come with the failed ones first, then the ones met today, then the last ones seen', async () => {
    await save(...[TABERU, NOMU, KAO].map((word) => knew(word, now - 5 * DAY)));
    await save(
      failed(KAO, now - 40 * MINUTE),
      knew(KAO, now - 30 * MINUTE),
      knew(YABAI, now - 20 * MINUTE),
      knew(TABERU, now - 10 * MINUTE),
      knew(NOMU, now - 5 * MINUTE),
    );

    expect(await listen()).toEqual({
      words: [
        { key: keyOf(KAO), headword: '顔', reading: 'かお', meaning: 'face' },
        { key: keyOf(YABAI), headword: 'やばい', meaning: 'dangerous' },
        { key: keyOf(NOMU), headword: '飲む' },
        { key: keyOf(TABERU), headword: '食べる' },
      ].map((word) => expect.objectContaining({ ...word, scenes: [scene(word.key)] })),
      total: 4,
      isToday: true,
    });
  });

  it('can be only the ones that got away', async () => {
    await save(...[TABERU, NOMU, KAO].map((word) => knew(word, now - 5 * DAY)));
    await save(failed(KAO, now - 40 * MINUTE), knew(KAO, now - 30 * MINUTE), knew(TABERU, now - 10 * MINUTE));
    expect(await listen('missed')).toMatchObject({ words: [{ key: keyOf(KAO) }], total: 1, isToday: true });
  });

  it('leave out what they took back, paused, removed or did not answer', async () => {
    const undone = knew(TABERU, now - MINUTE);
    await save(undone, knew(NOMU, now - MINUTE), knew(KAO, now - MINUTE), knew(YABAI, now - MINUTE));
    await TestDataSource.query(`UPDATE "StudyReview" SET undone_at = now() WHERE client_id = $1`, [undone.clientId]);
    await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(NOMU)]);
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(KAO)]);

    expect(await listen()).toMatchObject({ words: [{ key: keyOf(YABAI) }], total: 1 });
  });

  it('are the ones of the last day they studied until they study today', async () => {
    await save(knew(KAO, now - 9 * DAY), knew(TABERU, now - 3 * DAY), knew(NOMU, now - 3 * DAY + MINUTE));
    expect(await listen()).toMatchObject({
      words: [{ key: keyOf(NOMU) }, { key: keyOf(TABERU) }],
      isToday: false,
    });

    await save(knew(KAO, now - MINUTE));
    expect(await listen()).toMatchObject({ words: [{ key: keyOf(KAO) }], isToday: true });
  });

  it('are none for someone who has not begun', async () => {
    expect(await listen()).toEqual({ words: [], total: 0, isToday: true });
  });
});

describe('the scenes of a word', () => {
  it('are not the ones that either of its cards showed lately', async () => {
    const { segments } = await seedTitle(['顔だ', '顔か']);
    const [read, written] = segments.map((segment) => segment.id);
    await save(knew(KAO, now - 2 * MINUTE, { segmentId: read }));
    await save(knew(KAO, now - MINUTE, { key: `${KAO.id}:かお:writing`, segmentId: written }));

    expect((await listen()).words).toHaveLength(1);
    expect(asked()).toEqual([
      expect.objectContaining({ wordId: KAO.id, count: 3, recent: expect.arrayContaining([read, written]) }),
    ]);
  });

  it('are the same all day, and others the next one', async () => {
    await save(knew(KAO, now - MINUTE));
    await listen();
    const [first] = asked();
    await listen('tomorrow');
    await listen();
    expect(asked()).toEqual([first]);

    vi.useFakeTimers({ now: now + DAY, toFake: ['Date'] });
    try {
      await listen();
    } finally {
      vi.useRealTimers();
    }
    expect(asked()[0]?.seed).not.toBe(first?.seed);
  });

  it('may not exist: the word is counted and left out', async () => {
    await save(knew(KAO, now - MINUTE), knew(NOMU, now - MINUTE));
    pickScenes.mockImplementation(async () => new Map([[keyOf(KAO), [scene('one')]]]));

    expect(await listen()).toMatchObject({ words: [{ key: keyOf(KAO) }], total: 2 });
  });
});

it('does not play a scene for two words while the second one has others', async () => {
  await save(knew(KAO, now - MINUTE), knew(NOMU, now - 2 * MINUTE), knew(TABERU, now - 3 * MINUTE));
  pickScenes.mockImplementation(
    async () =>
      new Map([
        [keyOf(KAO), [scene('shared'), scene('of the face')]],
        [keyOf(NOMU), [scene('shared'), scene('of drinking')]],
        [keyOf(TABERU), [scene('shared')]],
      ]),
  );

  expect((await listen()).words.map(({ scenes }) => scenes)).toEqual([
    [scene('shared'), scene('of the face')],
    [scene('of drinking')],
    [scene('shared')],
  ]);
});

it('gives the words that come back tomorrow, the most forgotten first', async () => {
  await settled(TABERU, 2, 1);
  await settled(NOMU, 9, 1);
  await settled(KAO, 9, 0);
  await settled(YABAI, 9, 2);

  expect(await heard('tomorrow')).toEqual([keyOf(NOMU), keyOf(TABERU)]);
});

it('gives the words that keep being forgotten, the worst first', async () => {
  await settled(TABERU, 2, 9, { lapses: 6 });
  await settled(NOMU, 2, 9, { lapses: 11 });
  await settled(KAO, 2, 9, { lapses: 5 });
  await settled(YABAI, 2, 9, { lapses: 12 });
  await actOnCards(TestDataSource, reader.id, 'suspend', [keyOf(YABAI)]);

  expect(await heard('slipping')).toEqual([keyOf(NOMU), keyOf(TABERU)]);
});

it('stops at sixty words, and says how many there are', async () => {
  await TestDataSource.query(
    `INSERT INTO "StudyCard" (user_id, word_id, reading, state, stability, difficulty, due_at, last_review_at, lapses, added_from)
     SELECT $1, n, 'あ', 2, 10, 5, now(), now(), 6, 'word' FROM generate_series(1, 70) n`,
    [reader.id],
  );

  const list = await listen('slipping');

  expect(list.words).toHaveLength(60);
  expect(list.total).toBe(70);
});
