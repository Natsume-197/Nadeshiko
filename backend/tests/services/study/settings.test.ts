import { beforeEach, describe, expect, it } from 'vitest';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { MAX_INTERVAL_DAYS } from '@brigadasos/nadeshiko-shared/study';
import type { User } from '@app/models';
import { saveReviews } from '@app/services/study/reviews';
import {
  extraLeftOf,
  extraNewOn,
  loadStudySettings,
  newLeftOf,
  nextReminder,
  readDeckPatch,
  readDeckSettings,
  readSettingsPatch,
  rulesOf,
  updateStudySettings,
} from '@app/services/study/settings';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { DAY, knew, seedWords, TABERU } from '../../helpers/studyFixtures';

setupTestSuite();

let reader: User;

beforeEach(async () => {
  reader = (await seedCoreFixtures()).users.regular;
});

describe('settings', () => {
  it('start with 10 new words a day, 90% and two buttons', async () => {
    const settings = await loadStudySettings(TestDataSource, reader.id);

    expect(settings).toMatchObject({ newPerDay: 10, retention: 0.9, dayStartHour: 4, started: false, weights: null });
    expect(settings.options).toMatchObject({ buttons: 2, front: 'word', template: 'senren', learningSteps: [10] });
    expect(settings.options).toMatchObject({ swipe: true, swipeMouse: false, swipeLeft: 'again', swipeRight: 'good' });
  });

  it('keep what a change does not mention', async () => {
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 25, options: { buttons: 4 } });
    const after = await updateStudySettings(TestDataSource, reader.id, { options: { backSound: 'none' } });

    expect(after).toMatchObject({ newPerDay: 25, started: true, options: { buttons: 4, backSound: 'none' } });
    expect(await loadStudySettings(TestDataSource, reader.id)).toEqual(after);
    // Only what somebody has chosen: the rest can still follow the usual.
    const [{ options }] = await TestDataSource.query('SELECT options FROM "StudySettings" WHERE user_id = $1', [
      reader.id,
    ]);
    expect(options).toEqual({ buttons: 4, backSound: 'none', fsrs: after.options.fsrs });
  });

  it.each([
    ['a number out of range', { newPerDay: 201 }],
    ['a retention nobody can keep', { retention: 0.99 }],
    ['a time zone that does not exist', { timeZone: 'Mars/Olympus' }],
    ['an option that does not exist', { options: { colour: 'red' } }],
    ['a week with no day to study', { options: { weekdayLoad: [0, 0, 0, 0, 0, 0, 0] } }],
    ['a template that is a path', { options: { template: '../kiku' } }],
    ['a reminder at an hour no clock has', { options: { reminder: { hour: 24, email: false } } }],
    ['a catch-up of no cards a day', { options: { catchUp: { perDay: 0, since: 20_800 } } }],
    ['fewer than no reviews a day', { options: { maxReviews: -1 } }],
    ['new words that wait for a week', { options: { pauseNewAbove: 'week' } }],
    ['more than five minutes to answer a card', { options: { failAfter: 301 } }],
    ['a rest after no whole card', { options: { restEvery: 0.5 } }],
    ['more than a hundred years without a word', { options: { longestWait: 36_501 } }],
    ['cards of a size that is not offered', { options: { textSize: 'huge' } }],
    ['a sound faster than its scene', { options: { soundSpeed: 1.5 } }],
    ['the state of a word neither shown nor hidden', { options: { standing: 'yes' } }],
    ['a chart neither shown nor hidden', { options: { forecast: null } }],
    ['first steps neither done nor to do', { options: { introduced: 'yes' } }],
    ['a paused deck that waits a little', { options: { pausedWait: 1 } }],
    ['a drag to a side that answers nothing known', { options: { swipeLeft: 'maybe' } }],
    ['an order of dictionaries without its ids', { options: { dictionaries: [{ on: true }] } }],
    ['the same dictionary twice', { options: { dictionaries: [1, 2].map(() => ({ id: 'jmdict', on: true })) } }],
    [
      'more dictionaries than anybody can have',
      { options: { dictionaries: Array.from({ length: 51 }, (_, i) => ({ id: `custom:${i}`, on: true })) } },
    ],
    ['a sound nobody has', { options: { frontSound: 'song' } }],
    ['a key for something that is not done with one', { options: { keys: { explode: 'x' } } }],
    ['a key that is a whole sentence', { options: { keys: { undo: 'press this' } } }],
    ['weights from an origin of its own', { weights: null, weightsFrom: 'fit' }],
    ['weights of no FSRS', { weights: Array(30).fill(0.5) }],
    ['an FSRS that is not here', { options: { fsrs: 5 } }],
    ['a setting that does not exist', { userId: 1 }],
    ['something that is not an object', [1]],
  ])('refuse %s', (_, patch) => {
    expect(readSettingsPatch(patch)).toBeNull();
  });

  it('have the longest wait of the reader, or the longest there is', async () => {
    const usual = await loadStudySettings(TestDataSource, reader.id);
    expect(rulesOf(usual).maxIntervalDays).toBe(MAX_INTERVAL_DAYS);

    const own = await updateStudySettings(TestDataSource, reader.id, { options: { longestWait: 180 } });
    expect(rulesOf(own).maxIntervalDays).toBe(180);
  });

  it('take how the cards look and sound, and the charts of the start page', () => {
    const options = {
      standing: true,
      textSize: 'largest',
      soundSpeed: 0.75,
      calendar: false,
      forecast: false,
      introduced: true,
    };

    expect(readSettingsPatch({ options })).toEqual({ options });
  });

  it('take what the site sends', () => {
    const patch = { newPerDay: 0, retention: 0.85, timeZone: 'Asia/Tokyo', options: { learningSteps: [1, 10] } };

    expect(readSettingsPatch(patch)).toEqual(patch);
  });

  it('put an odd day of the week in the rules only when the reader asked for one', async () => {
    const plain = await loadStudySettings(TestDataSource, reader.id);
    const light = { ...plain, options: { ...plain.options, weekdayLoad: [0.5, 1, 1, 1, 1, 1, 1] } };

    expect(rulesOf(plain)).not.toHaveProperty('weekdayLoad');
    expect(rulesOf(light).weekdayLoad).toEqual([0.5, 1, 1, 1, 1, 1, 1]);
  });

  it('allow the extra words asked for only on the day they were asked for', async () => {
    const plain = await loadStudySettings(TestDataSource, reader.id);
    const settings = { ...plain, options: { ...plain.options, extraNew: { day: 20_800, decks: { 7: 5, 0: 1 } } } };

    expect([20_800, 20_801].map((day) => extraNewOn(settings, day))).toEqual([{ 7: 5, 0: 1 }, {}]);
    expect([2, 9].map((begun) => extraLeftOf(settings, 5, begun))).toEqual([3, 0]);
  });

  it('allow only the words saved by hand on a day set to "None", up to the amount of a day', async () => {
    const plain = await loadStudySettings(TestDataSource, reader.id);
    // Day 0 was a Thursday, and so is 20,804; the next one is a normal day.
    const settings = { ...plain, options: { ...plain.options, weekdayLoad: [1, 1, 1, 1, 0, 1, 1] } };

    expect([0, 3, 30].map((saved) => newLeftOf(settings, 20_804, 0, saved))).toEqual([0, 3, 10]);
    expect(newLeftOf(settings, 20_804, 4, 30)).toBe(6);
    expect([0, 3, 30].map((saved) => newLeftOf(settings, 20_805, 4, saved))).toEqual([6, 6, 6]);
  });
});

describe('what a deck decides for itself', () => {
  it('is some of the settings, and the rest is left to the reader', () => {
    const own = { newPerDay: 0, retention: 0.95, maxReviews: 50, learningSteps: [1, 10], profile: 1_790_000_000_000 };
    expect(readDeckPatch(own)).toEqual({ own, usual: [] });
    expect(readDeckPatch({ newPerDay: 5, retention: null, order: null })).toEqual({
      own: { newPerDay: 5 },
      usual: ['retention', 'order'],
    });
  });

  it.each([
    ['a number out of range', { newPerDay: 201 }],
    ['a setting that is of all the decks', { weekdayLoad: [1, 1, 1, 1, 1, 1, 0] }],
    ['a setting that does not exist', { colour: 'red' }],
    ['something that is not an object', [1]],
  ])('is not %s', (_, patch) => {
    expect(readDeckPatch(patch)).toBeNull();
  });

  it('is read without what makes no sense any more', () => {
    expect(readDeckSettings({ newPerDay: 5, order: 'loud', colour: 'red' })).toEqual({ newPerDay: 5 });
    expect(readDeckSettings(null)).toEqual({});
  });
});

describe('the scheduling weights', () => {
  const weights = [...usualWeights(6)];
  weights[2] = 3;

  it('remember where they came from and when', async () => {
    const typed = await updateStudySettings(TestDataSource, reader.id, { weights });
    expect(typed).toMatchObject({ weights, weightsFrom: 'hand' });
    expect(typed.weightsAt).toBeGreaterThan(Date.now() - 60_000);

    await updateStudySettings(TestDataSource, reader.id, { weights, weightsFrom: 'fit' });
    const later = await updateStudySettings(TestDataSource, reader.id, { newPerDay: 5 });
    expect(later).toMatchObject({ weights, weightsFrom: 'fit' });

    const usual = await updateStudySettings(TestDataSource, reader.id, { weights: null });
    expect(usual).toMatchObject({ weights: null, weightsFrom: null, weightsAt: null });
  });

  it('are the usual ones of the FSRS a reader chooses, or their own of that one', async () => {
    await updateStudySettings(TestDataSource, reader.id, { weights });
    expect((await loadStudySettings(TestDataSource, reader.id)).options.fsrs).toBe(6);
    const seven = await updateStudySettings(TestDataSource, reader.id, { options: { fsrs: 7 } });
    expect(seven).toMatchObject({ weights: null, weightsFrom: null, options: { fsrs: 7 } });
    expect(rulesOf(seven).weights).toEqual(usualWeights(7));

    const kept = await updateStudySettings(TestDataSource, reader.id, { newPerDay: 5, options: { buttons: 4 } });
    expect(kept.options.fsrs).toBe(7);
    // What they had is still theirs when they go back to it.
    const six = await updateStudySettings(TestDataSource, reader.id, { options: { fsrs: 6 } });
    expect(six).toMatchObject({ weights, weightsFrom: 'hand', weightsAt: expect.any(Number), kept: {} });
    // The usual ones that they go back to are only of that one.
    const own = usualWeights(7).with(2, 3);
    await updateStudySettings(TestDataSource, reader.id, { weights: own });
    await updateStudySettings(TestDataSource, reader.id, { options: { fsrs: 6 } });
    const usual = await updateStudySettings(TestDataSource, reader.id, { weights: null });
    expect(usual).toMatchObject({ weights: null, options: { fsrs: 6 }, kept: { 7: { weights: own } } });
    expect(rulesOf(usual).weights).toEqual(usualWeights(6));
    const again = await updateStudySettings(TestDataSource, reader.id, { options: { fsrs: 7 } });
    expect(again).toMatchObject({ weights: own, kept: {} });
  });

  it('choose their own FSRS when they are typed', async () => {
    const patch = readSettingsPatch({ weights: [...usualWeights(7)] });
    const seven = await updateStudySettings(TestDataSource, reader.id, patch ?? {});
    expect(seven).toMatchObject({ weights: usualWeights(7), weightsFrom: 'hand', options: { fsrs: 7 } });
    expect(await loadStudySettings(TestDataSource, reader.id)).toEqual(seven);

    // Going back to the usual ones stays with it.
    const usual = await updateStudySettings(TestDataSource, reader.id, { weights: null });
    expect(usual).toMatchObject({ weights: null, options: { fsrs: 7 } });
    const six = await updateStudySettings(TestDataSource, reader.id, { weights });
    expect(six).toMatchObject({ weights, options: { fsrs: 6 } });
  });
});

describe('the reminder', () => {
  const remindAt = async () =>
    (await TestDataSource.query(`SELECT remind_at FROM "StudySettings" WHERE user_id = $1`, [reader.id]))[0].remind_at;

  it('is set for the next time that hour comes on the clock of the reader', async () => {
    const settings = await loadStudySettings(TestDataSource, reader.id);
    const at = (iso: string, timeZone: string) =>
      new Date(
        nextReminder(
          { ...settings, timeZone, options: { ...settings.options, reminder: { hour: 19 } } },
          Date.parse(iso),
        ) ?? 0,
      ).toISOString();

    expect(at('2026-12-22T09:00:00Z', 'Asia/Tokyo')).toBe('2026-12-22T10:00:00.000Z');
    expect(at('2026-12-22T10:00:00Z', 'Asia/Tokyo')).toBe('2026-12-23T10:00:00.000Z');
    // India is half an hour off, and browsers still call its zone by a name Postgres may not know.
    expect(at('2026-12-22T09:00:00Z', 'Asia/Calcutta')).toBe('2026-12-22T13:30:00.000Z');
    // The clocks go forward in between: 19:00 is an hour earlier for everyone else.
    expect(at('2026-03-28T18:30:00Z', 'Europe/Madrid')).toBe('2026-03-29T17:00:00.000Z');
  });

  it('is off until asked for, and off again when taken away', async () => {
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 5 });
    expect(await remindAt()).toBeNull();

    await updateStudySettings(TestDataSource, reader.id, { options: { reminder: { hour: 8 } } });
    const next = await remindAt();
    expect(next.getTime()).toBeGreaterThan(Date.now());
    expect(next.getTime()).toBeLessThanOrEqual(Date.now() + DAY);

    await updateStudySettings(TestDataSource, reader.id, { options: { reminder: null } });
    expect(await remindAt()).toBeNull();
  });

  it('waits for the job that sends it when something else changes after its hour', async () => {
    await updateStudySettings(TestDataSource, reader.id, { options: { reminder: { hour: 8 } } });
    const struck = new Date(Date.now() - 60_000);
    await TestDataSource.query('UPDATE "StudySettings" SET remind_at = $2 WHERE user_id = $1', [
      reader.id,
      struck.toISOString(),
    ]);

    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 7 });
    expect(await remindAt()).toEqual(struck);

    await updateStudySettings(TestDataSource, reader.id, { options: { reminder: { hour: 9 } } });
    expect((await remindAt()).getTime()).toBeGreaterThan(Date.now());
  });
});

describe('moving the clock', () => {
  const dueAt = async () =>
    (await TestDataSource.query(`SELECT due_at FROM "StudyCard" WHERE user_id = $1`, [reader.id]))[0].due_at;

  /** The calendar day and hour a card is due, on some clock. */
  const local = (at: Date, timeZone: string) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(at);

  it('keeps a card on its day after a trip to another time zone', async () => {
    await seedWords([TABERU]);
    await updateStudySettings(TestDataSource, reader.id, { timeZone: 'America/Bogota' });
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now())]);
    const before = local(await dueAt(), 'America/Bogota');
    expect(before).toMatch(/ 04:00$/);

    await updateStudySettings(TestDataSource, reader.id, { timeZone: 'Asia/Tokyo' });

    expect(local(await dueAt(), 'Asia/Tokyo')).toBe(before);
  });

  it('takes the names of zones that browsers use and Postgres does not know', async () => {
    await seedWords([TABERU]);
    await updateStudySettings(TestDataSource, reader.id, { timeZone: 'Europe/Madrid' });
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now())]);
    const before = local(await dueAt(), 'Europe/Madrid');

    for (const timeZone of ['Asia/Calcutta', 'Europe/Kiev', 'Asia/Saigon', 'America/Buenos_Aires']) {
      await updateStudySettings(TestDataSource, reader.id, { timeZone });
      expect(local(await dueAt(), timeZone)).toBe(before);
    }
  });

  it('keeps a card on its day when the day starts at another hour', async () => {
    await seedWords([TABERU]);
    await updateStudySettings(TestDataSource, reader.id, { timeZone: 'Europe/Madrid' });
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now())]);
    const before = local(await dueAt(), 'Europe/Madrid');

    await updateStudySettings(TestDataSource, reader.id, { dayStartHour: 0 });

    expect(local(await dueAt(), 'Europe/Madrid')).toBe(before.replace('04:00', '00:00'));
  });
});
