import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { DAY, KAO, knew, MINUTE, NOMU, seedAnkiDeck, seedWords, TABERU, YABAI } from '../../helpers/studyFixtures';

const search = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { addCards } from '@app/services/study/cards';
import { saveReviews, undoReview } from '@app/services/study/reviews';
import { endRounds, extendRounds, roundsState, startRounds } from '@app/services/study/rounds';
import { loadStudySettings, todayOf, updateStudySettings } from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';

setupTestSuite();

const now = Date.now();
const ASKED = { minutes: 180, every: 60, cards: null, late: 'spread' } as const;
let reader: User;

beforeEach(async () => {
  search.mockReset().mockResolvedValue({ aggregations: {} });
  resetStudySourceCaches();
  ({ regular: reader } = (await seedCoreFixtures()).users);
  await seedWords([TABERU, NOMU, KAO, YABAI]);
  // The middle of their study day, whatever the hour of the test is.
  const dayStartHour = (new Date(now).getUTCHours() + 12) % 24;
  await updateStudySettings(TestDataSource, reader.id, { timeZone: 'UTC', dayStartHour, newPerDay: 10 });
  await addCards(
    TestDataSource,
    reader.id,
    [TABERU, NOMU, KAO].map((word) => ({ wordId: word.id, reading: word.kana[0] ?? '', origin: 'word' as const })),
  );
});

const settings = () => loadStudySettings(TestDataSource, reader.id);
const state = async (at = now) => roundsState(TestDataSource, reader, await settings(), at);

describe('today in rounds', () => {
  it('counts each card once, from when they began, and what is left', async () => {
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now - 90 * MINUTE)]);
    expect(await state()).toMatchObject({ rounds: null, times: [], left: 2, last: null });

    await startRounds(TestDataSource, reader.id, ASKED, now - 60 * MINUTE);
    const answer = knew(NOMU, now - 30 * MINUTE);
    await saveReviews(TestDataSource, reader.id, [answer, knew(TABERU, now - 20 * MINUTE)]);
    expect(await state()).toMatchObject({
      rounds: {
        from: now - 60 * MINUTE,
        until: now + 120 * MINUTE,
        every: 60,
        cards: null,
        late: 'spread',
        extra: null,
      },
      times: [now - 30 * MINUTE],
      left: 1,
      last: null,
    });
    expect((await state()).pace).toBeGreaterThan(0);

    await undoReview(TestDataSource, reader.id, answer.clientId);
    expect(await state()).toMatchObject({ times: [] });
  });

  it('has the cards done in their Anki too, also away from here', async () => {
    await startRounds(TestDataSource, reader.id, ASKED, now - 60 * MINUTE);
    const deck = await seedAnkiDeck(reader.id, [
      { word: '一', state: 2, days: 5, last: now - 40 * MINUTE },
      { word: '二', state: 2, days: 5, last: now - 10 * MINUTE },
      { word: '三', state: 2, days: 5, last: now - 2 * DAY },
      { word: '四', state: 2, days: 5, last: now - 3 * MINUTE },
    ]);
    // The second was answered here twice, and the fourth before the rounds and again in them.
    for (const [card, ago] of [
      [2, 30],
      [2, 10],
      [4, 70],
      [4, 3],
    ] as const) {
      await TestDataSource.query(
        `INSERT INTO "AnkiReview" (user_id, client_id, deck_id, card_id, rating, reviewed_at, "interval")
         VALUES ($1, gen_random_uuid(), $2, $3, 3, $4, 5)`,
        [reader.id, deck, card, new Date(now - ago * MINUTE)],
      );
    }
    expect((await state()).times).toEqual([now - 40 * MINUTE, now - 30 * MINUTE]);
  });

  it('end with the study day, and leave how they went for the next time', async () => {
    const { timeZone, dayStartHour } = await settings();
    const end = studyDayStart(todayOf(await settings(), now) + 1, timeZone, dayStartHour);
    const { options } = await startRounds(TestDataSource, reader.id, { ...ASKED, minutes: 1_440 }, now);
    expect(options.rounds).toMatchObject({ from: now, until: end });

    await startRounds(TestDataSource, reader.id, ASKED, now);
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, now + 1)]);
    const tomorrow = await state(end + MINUTE);
    expect(tomorrow).toMatchObject({ rounds: null, times: [] });
    expect(tomorrow.last).toEqual({
      day: todayOf(await settings(), now),
      done: 1,
      minutes: 180,
      every: 60,
      late: 'spread',
    });
  });

  it('take more time only once they are over, and can be left', async () => {
    await expect(extendRounds(TestDataSource, reader.id, 60, now)).rejects.toThrow('No rounds');
    await startRounds(TestDataSource, reader.id, ASKED, now - 200 * MINUTE);
    await extendRounds(TestDataSource, reader.id, 30, now);
    const { options } = await extendRounds(TestDataSource, reader.id, 60, now + 40 * MINUTE);
    expect(options.rounds?.extra).toEqual({ from: now, until: now + 100 * MINUTE });

    await endRounds(TestDataSource, reader.id);
    await endRounds(TestDataSource, reader.id);
    expect(await state()).toMatchObject({ rounds: null, last: null });
  });
});
