import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { Notification, User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { DAY, KAO, knew, MINUTE, NOMU, seedAnkiDeck, seedWords, TABERU } from '../../helpers/studyFixtures';

const search = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import * as ankiDeck from '@app/services/anki/deck/choice';
import * as emailQueue from '@app/workers/emailQueue';
import { unsubscribeFromProductEmails, updateEmailPreferences } from '@app/services/email/unsubscribe';
import * as notificationSettings from '@app/services/notifications/settings';
import { addCards } from '@app/services/study/cards';
import { isOnTime, nextInRow, reminderState, sendDueReminders } from '@app/services/study/reminders';
import { saveReviews } from '@app/services/study/reviews';
import {
  loadStudySettings,
  nextReminder,
  updateStudySettings,
  type StudyOptions,
  type StudySettings,
} from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';
import * as summaryModule from '@app/services/study/summary';

setupTestSuite();

const HOUR = 60 * MINUTE;
let users: Awaited<ReturnType<typeof seedCoreFixtures>>['users'];
let reader: User;
let mail: MockInstance<typeof emailQueue.sendEmailJob>;

beforeEach(async () => {
  search.mockReset().mockResolvedValue({ aggregations: {} });
  resetStudySourceCaches();
  mail = vi.spyOn(emailQueue, 'sendEmailJob').mockResolvedValue('job');
  users = (await seedCoreFixtures()).users;
  reader = users.regular;
  await seedWords([TABERU, NOMU, KAO]);
});
afterEach(() => vi.restoreAllMocks());

/** The bell of a reader, latest first. */
const bell = (user = reader) => Notification.find({ where: { userId: user.id }, order: { createdAt: 'DESC' } });
const remindAt = async (user = reader): Promise<Date | null> =>
  (await TestDataSource.query('SELECT remind_at FROM "StudySettings" WHERE user_id = $1', [user.id]))[0]?.remind_at;
const moveTo = (at: number, user = reader) =>
  TestDataSource.query('UPDATE "StudySettings" SET remind_at = $2 WHERE user_id = $1', [
    user.id,
    new Date(at).toISOString(),
  ]);
const sweep = () => sendDueReminders(TestDataSource);

/** A reader with words, whose hour struck a moment ago in the middle of their study day. */
async function due(options: Partial<StudyOptions> = {}, user = reader): Promise<void> {
  await addCards(
    TestDataSource,
    user.id,
    [TABERU, NOMU].map((word) => ({ wordId: word.id, reading: word.kana[0] as string, origin: 'word' as const })),
  );
  const hour = new Date().getUTCHours();
  await updateStudySettings(TestDataSource, user.id, {
    timeZone: 'UTC',
    dayStartHour: (hour + 12) % 24,
    options: { reminder: { hour }, ...options },
  });
  await moveTo(Date.now() - 1000, user);
}

describe('a reader whose hour has come', () => {
  it('gets one notice with what the page says, and is looked at again the next day', async () => {
    await due();
    const settings = await loadStudySettings(TestDataSource, reader.id);
    const { minutes } = await summaryModule.studySummary(TestDataSource, reader, settings);

    await sweep();
    await sweep();

    const [notice, ...more] = await bell();
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ kind: 'study-reminder', payload: { cards: 2, minutes }, groupCount: 1 });
    expect(mail).not.toHaveBeenCalled();
    expect((await remindAt())?.getTime()).toBe(nextReminder(settings));
    expect((await loadStudySettings(TestDataSource, reader.id)).options.reminded).toMatchObject({ inRow: 1 });
  });

  it('gets the email too when they asked for it, until they say no from its link', async () => {
    await due();
    await updateEmailPreferences(reader.id, { study: true });
    await sweep();

    expect(mail).toHaveBeenCalledOnce();
    const [message] = mail.mock.calls[0] ?? [];
    expect(message).toMatchObject({ kind: 'study-reminder', to: reader.email, userId: reader.id });
    expect(message?.html).toContain('2 words are waiting for you today, about 1 minute of review.');
    expect(message?.html).toContain('/study/review?');
    expect(message?.html).not.toMatch(/!(?!doctype)[\s<]/i);
    expect(message?.unsubscribeUrl).toContain('/v1/email/unsubscribe?token=');
    expect(await reminderState(TestDataSource, reader.id)).toEqual({
      site: true,
      email: true,
      emails: true,
      quiet: false,
    });

    await unsubscribeFromProductEmails(reader.id);
    expect(await reminderState(TestDataSource, reader.id)).toMatchObject({ email: false, emails: false });
  });

  it('folds today into the notice of yesterday that is still unread', async () => {
    await due({ reminded: { at: Date.now() - DAY, inRow: 1 } });
    await Notification.create({
      userId: reader.id,
      kind: 'study-reminder',
      payload: { cards: 9, minutes: 9 },
      groupKey: 'study-reminder',
    }).save();
    await sweep();

    const notices = await bell();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ payload: { cards: 2 } });
  });

  it('is told of the deck of their Anki with the rest', async () => {
    vi.spyOn(ankiDeck, 'deckWaiting').mockResolvedValue({ learning: 0, later: 3, due: 5, fresh: 2, minutes: 4 });
    await due();
    const { minutes } = await summaryModule.studySummary(
      TestDataSource,
      reader,
      await loadStudySettings(TestDataSource, reader.id),
    );
    await sweep();
    expect((await bell())[0]?.payload).toEqual({ cards: 9, minutes: minutes + 4 });
  });

  it('is told nothing about a pile after a break', async () => {
    await due();
    const real = summaryModule.studyWaiting;
    vi.spyOn(summaryModule, 'studyWaiting').mockImplementation(async (...args) => ({
      ...(await real(...args)),
      behind: { waiting: 640 },
    }));
    await sweep();
    expect((await bell())[0]?.payload).toEqual({});
  });
});

describe('nobody is reminded', () => {
  const nothing = async (user = reader) => {
    await sweep();
    expect(await bell(user)).toEqual([]);
    expect(mail).not.toHaveBeenCalled();
    // Looked at again on another day, not at every run.
    const next = await remindAt(user);
    expect(next === null || next.getTime() > Date.now()).toBe(true);
  };

  it('when nothing waits', async () => {
    await due();
    await TestDataSource.query('DELETE FROM "StudyCard" WHERE user_id = $1', [reader.id]);
    await nothing();
  });

  it.each([0, 1, 2])('who has answered today, wherever it was (origin %i)', async (origin) => {
    await due();
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now() - MINUTE)]);
    await TestDataSource.query('UPDATE "StudyReview" SET origin = $2 WHERE user_id = $1', [reader.id, origin]);
    await nothing();
  });

  it('who has studied today in Anki, or its deck here', async () => {
    await due();
    const last = Date.now() - MINUTE;
    const deck = await seedAnkiDeck(reader.id, [{ word: TABERU, state: 2, days: 3, last }]);
    await nothing();

    await TestDataSource.query('UPDATE "AnkiEntry" SET last_review_at = NULL');
    await moveTo(Date.now() - 1000);
    await TestDataSource.query(
      `INSERT INTO "AnkiReview" (user_id, client_id, deck_id, card_id, rating, reviewed_at, interval)
       VALUES ($1, gen_random_uuid(), $2, 1, 3, $3, 5)`,
      [reader.id, deck, new Date(last).toISOString()],
    );
    await nothing();
  });

  it.each([{ banned: true }, { isActive: false }, { isVerified: false }])('with an account like %o', async (state) => {
    await due();
    await User.update(reader.id, state);
    await nothing();
  });

  it('who has turned the bell off and never asked for the email', async () => {
    await due();
    await User.update(reader.id, { preferences: { siteNotifications: { study: false } } });
    await nothing();
  });

  it('twice on a study day, whatever they change', async () => {
    await due({ reminded: { at: Date.now() - 2 * HOUR, inRow: 1 } });
    await nothing();
  });

  it('who has turned it off since', async () => {
    await due();
    await TestDataSource.query(
      `UPDATE "StudySettings" SET options = options || '{"reminder":null}' WHERE user_id = $1`,
      [reader.id],
    );
    await nothing();
    expect(await remindAt()).toBeNull();
  });

  it('while the site has it off altogether', async () => {
    vi.spyOn(notificationSettings, 'isChannelEnabled').mockResolvedValue(false);
    await due();
    await sweep();
    expect(await bell()).toEqual([]);
  });
});

describe('three in a row without an answer', () => {
  it('make it quiet, until the reader studies again', async () => {
    await due({ reminded: { at: Date.now() - DAY, inRow: 2 } });
    await sweep();
    expect(await bell()).toHaveLength(1);
    expect((await reminderState(TestDataSource, reader.id)).quiet).toBe(true);

    await updateStudySettings(TestDataSource, reader.id, { options: { reminded: { at: Date.now() - DAY, inRow: 3 } } });
    await moveTo(Date.now() - 1000);
    await sweep();
    expect(await bell()).toHaveLength(1);

    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now() - DAY + HOUR)]);
    expect((await reminderState(TestDataSource, reader.id)).quiet).toBe(false);
    await moveTo(Date.now() - 1000);
    await sweep();
    expect((await loadStudySettings(TestDataSource, reader.id)).options.reminded?.inRow).toBe(1);
  });
});

describe('a sweep', () => {
  it('goes on after a reader who fails, and tries that one again the next time', async () => {
    await due();
    await due({}, users.kevin);
    const real = summaryModule.studyWaiting;
    const broken = vi.spyOn(summaryModule, 'studyWaiting').mockImplementation(async (db, who, settings) => {
      if (who.id === reader.id) throw new Error('broken');
      return real(db, who, settings);
    });

    await sweep();
    expect(await bell()).toEqual([]);
    expect(await bell(users.kevin)).toHaveLength(1);

    broken.mockRestore();
    await sweep();
    expect(await bell()).toHaveLength(1);
    expect(await bell(users.kevin)).toHaveLength(1);
  });

  it('sends nothing for a reader somebody else has claimed, or who is gone, meanwhile', async () => {
    await due();
    await due({}, users.kevin);
    const real = summaryModule.studyWaiting;
    vi.spyOn(summaryModule, 'studyWaiting').mockImplementation(async (db, who, settings) => {
      const waiting = await real(db, who, settings);
      if (who.id === reader.id) await moveTo(Date.now() + DAY);
      else await TestDataSource.query('DELETE FROM "StudySettings" WHERE user_id = $1', [who.id]);
      return waiting;
    });
    await sweep();
    expect(await Notification.count()).toBe(0);
  });

  it('ends when its time is up, and leaves whoever is left to the next run', async () => {
    await due();
    await due({}, users.kevin);
    let time = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (time += 10 * MINUTE));
    await sweep();
    expect(await Notification.count()).toBe(0);

    clock.mockRestore();
    await sweep();
    expect(await Notification.count()).toBe(2);
  });

  it('leaves alone those whose time has not come', async () => {
    await due();
    await moveTo(Date.now() + HOUR);
    const look = vi.spyOn(User, 'find');
    await sweep();
    expect(look).not.toHaveBeenCalled();
  });
});

describe('the clock of the reader', () => {
  let base: StudySettings;
  beforeEach(async () => {
    base = await loadStudySettings(TestDataSource, reader.id);
  });
  const on = (timeZone: string, hour: number, more: Partial<StudyOptions> = {}): StudySettings => ({
    ...base,
    timeZone,
    options: { ...base.options, reminder: { hour }, ...more },
  });
  const at = (iso: string) => Date.parse(iso);
  const next = (settings: StudySettings, iso: string) => new Date(nextReminder(settings, at(iso)) ?? 0).toISOString();

  it.each([
    ['half an hour off', 'Asia/Kolkata', 9, '2026-12-22T00:00:00Z', '2026-12-22T03:30:00.000Z'],
    ['three quarters off', 'Asia/Kathmandu', 9, '2026-12-22T00:00:00Z', '2026-12-22T03:15:00.000Z'],
    ['turned on at 20:00 for 9:00', 'Europe/Madrid', 9, '2026-12-22T19:00:00Z', '2026-12-23T08:00:00.000Z'],
    // 2:30 to 3:00 does not exist that night in Madrid: it comes when the clocks move.
    ['an hour that is not there that day', 'Europe/Madrid', 2, '2026-03-28T12:00:00Z', '2026-03-29T01:00:00.000Z'],
    ['an hour that comes twice', 'Europe/Madrid', 2, '2026-10-24T12:00:00Z', '2026-10-25T00:00:00.000Z'],
    ['after the first of the two', 'Europe/Madrid', 2, '2026-10-25T00:20:00Z', '2026-10-26T01:00:00.000Z'],
  ])('strikes once a day: %s', (_name, timeZone, hour, now, expected) => {
    expect(next(on(timeZone, hour), now)).toBe(expected);
  });

  it('counts a reminder at 2:00 for the study day that began at 4:00 the morning before', () => {
    const settings = on('Europe/Madrid', 2, { reminded: { at: at('2026-12-22T01:00:00Z'), inRow: 1 } });
    // Studied on Tuesday evening: 2:00 on Wednesday is still Tuesday's.
    expect(nextInRow(settings, at('2026-12-22T19:00:00Z'), at('2026-12-23T01:00:00Z'))).toBeNull();
    expect(nextInRow(settings, null, at('2026-12-23T01:00:00Z'))).toBe(2);
  });

  it('gives no second notice on a day after a change of hour or zone', () => {
    const reminded = { at: at('2026-12-22T08:00:00Z'), inRow: 1 };
    expect(nextInRow(on('Europe/Madrid', 21, { reminded }), null, at('2026-12-22T20:00:00Z'))).toBeNull();
    // Off to Bogotá after the notice of 9:00 in Madrid, which was 3:00 there: another study day, and the same morning.
    const bogota = on('America/Bogota', 9, { reminded });
    expect(nextInRow(bogota, null, at('2026-12-22T14:00:00Z'))).toBeNull();
    expect(nextInRow(bogota, null, at('2026-12-23T14:00:00Z'))).toBe(2);
  });

  it('skips the hour that the servers slept through', () => {
    const settings = on('UTC', 9);
    const struck = at('2026-12-22T09:00:00Z');
    expect(isOnTime(settings, struck, at('2026-12-22T09:15:00Z'))).toBe(true);
    expect(isOnTime(settings, struck, at('2026-12-22T14:00:00Z'))).toBe(true);
    expect(isOnTime(settings, struck, at('2026-12-22T16:00:00Z'))).toBe(false);
    // Back a day later, a little after the hour of that day: that day's notice, and only that.
    expect(isOnTime(settings, struck, at('2026-12-23T09:30:00Z'))).toBe(true);
    expect(isOnTime(settings, struck, at('2026-12-23T20:00:00Z'))).toBe(false);
  });
});
