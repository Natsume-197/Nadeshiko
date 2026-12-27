import { In, type DataSource } from 'typeorm';
import { offersCatchUp, waitingNow } from '@brigadasos/nadeshiko-shared/study';
import { studyDayIso, studyDayOf, studyDayStart, HOUR_MS } from '@brigadasos/nadeshiko-shared/studyDay';
import type { ReminderState } from '@brigadasos/nadeshiko-shared/studyApi';
import { logger } from '@config/log';
import { sendStudyReminderEmail } from '@app/mailers/email';
import { User } from '@app/models';
import { deckWaiting } from '@app/services/anki/deck/choice';
import { acceptsProductEmails } from '@app/services/email/unsubscribe';
import { acceptsSiteNotifications, notify } from '@app/services/notifications/notify';
import { isChannelEnabled } from '@app/services/notifications/settings';
import type { Db } from './db';
import type { StudyReader } from './session';
import { loadStudySettings, nextReminder, todayOf, type StudySettings } from './settings';
import { studyWaiting } from './summary';
import { hasCaughtUp } from './workload';
import { sqlTime } from './db';

/**
 * One notice a day, at the hour the reader chose, when words wait and they have not studied yet.
 *
 * `remind_at` is when to look at a reader next. Whoever moves it to the next day is the only one who sends, so two
 * processes never remind anybody twice. One that dies in between takes that notice with it: better none than two.
 */

/** Readers looked up together. */
const BATCH = 100;
/** The servers were stopped at their hour. Past this, the reader waits for the next one instead. */
const LATE_MS = 6 * HOUR_MS;
/** Never two closer than this: another hour or time zone can put a new study day soon after the last notice. */
const GAP_MS = 12 * HOUR_MS;
/** Notices in a row without an answer after which it goes quiet until the reader studies again. */
const MAX_IN_ROW = 3;
/** In the bell, a notice nobody has read gives way to the next one. */
const NOTICE_KEY = 'study-reminder';
/** Whoever is left after this waits for the next run, which begins a few minutes later. */
const SWEEP_MS = 9 * 60_000;

/** The reader's latest answer, given here or anywhere else. */
async function lastAnswerAt(db: Db, userId: number, now: number): Promise<number | null> {
  const [row]: Array<{ at: Date | null }> = await db.query(
    `SELECT greatest(
       (SELECT reviewed_at FROM "StudyReview" WHERE user_id = $1 AND reviewed_at <= $2 AND undone_at IS NULL AND rating > 0
         ORDER BY reviewed_at DESC LIMIT 1),
       (SELECT reviewed_at FROM "AnkiReview" WHERE user_id = $1 AND reviewed_at <= $2 AND undone_at IS NULL
         ORDER BY reviewed_at DESC LIMIT 1),
       (SELECT max(last_review_at) FROM "AnkiEntry" e JOIN "AnkiDeck" d ON d.id = e.deck_id
         WHERE d.user_id = $1 AND last_review_at <= $2)) AS at`,
    [userId, new Date(now).toISOString()],
  );
  return row?.at?.getTime() ?? null;
}

/** When the study day of a moment began, on the clock the reader has now. */
const dayStartOf = (at: number, { timeZone, dayStartHour }: StudySettings): number =>
  studyDayStart(studyDayOf(at, timeZone, dayStartHour), timeZone, dayStartHour);

/** Notices in a row that got no answer. One from earlier on the day of the last notice is an answer too: what a reader
 * does in Anki can arrive later. */
function unanswered(settings: StudySettings, lastAnswer: number | null): number {
  const { reminded } = settings.options;
  if (!reminded) return 0;
  return lastAnswer !== null && lastAnswer >= dayStartOf(reminded.at, settings) ? 0 : reminded.inRow;
}

/** Which one in a row a notice at `now` would be. Null when it should not go out: one did on this study day or just
 * before, the reader has studied on it, or it has gone quiet. */
export function nextInRow(settings: StudySettings, lastAnswer: number | null, now: number): number | null {
  const today = dayStartOf(now, settings);
  const last = settings.options.reminded?.at ?? 0;
  if (Math.max(lastAnswer ?? 0, last) >= today || now - last < GAP_MS) return null;
  const before = unanswered(settings, lastAnswer);
  return before < MAX_IN_ROW ? before + 1 : null;
}

/** Whether `now` is still the hour the reader chose. `dueAt` is when they were to be looked at, which can be days ago. */
export function isOnTime(settings: StudySettings, dueAt: number, now: number): boolean {
  const { timeZone, options } = settings;
  if (!options.reminder) return false;
  const { hour } = options.reminder;
  const struckAt = studyDayStart(studyDayOf(now, timeZone, hour), timeZone, hour);
  return now - Math.max(dueAt, struckAt) <= LATE_MS;
}

interface Notice {
  inRow: number;
  /** What the start page says today. Null after a break: it offers a calm pace there, and never the total. */
  today: { cards: number; minutes: number } | null;
}

/** What to tell a reader now, or null when a notice would not help them. */
async function noticeFor(
  db: DataSource,
  reader: StudyReader,
  saved: StudySettings,
  now: number,
): Promise<Notice | null> {
  const inRow = nextInRow(saved, await lastAnswerAt(db, reader.id, now), now);
  if (inRow === null) return null;
  // The start page ends the catch-up when it opens. Here nobody would see it end.
  const settings = (await hasCaughtUp(db, reader.id, saved))
    ? { ...saved, options: { ...saved.options, catchUp: null } }
    : saved;
  const [here, inAnki] = await Promise.all([studyWaiting(db, reader, settings), deckWaiting(db, reader.id)]);
  const cards = waitingNow(here, now, settings.options.learnAhead * 60_000) + inAnki.due + inAnki.fresh;
  if (cards === 0) return null;
  return { inRow, today: offersCatchUp(here, settings) ? null : { cards, minutes: here.minutes + inAnki.minutes } };
}

interface Due {
  userId: number;
  dueAt: Date;
  /** The same to the microsecond, as Postgres has it. */
  stored: string;
}

/** The next readers whose time has come, after `last`. */
async function dueReaders(db: Db, now: number, last: Pick<Due, 'userId' | 'stored'>): Promise<Due[]> {
  return db.query(
    `SELECT user_id AS "userId", remind_at AS "dueAt", remind_at::text AS stored FROM "StudySettings"
      WHERE remind_at <= $1 AND (remind_at, user_id) > ($2::timestamptz, $3)
      ORDER BY remind_at, user_id LIMIT ${BATCH}`,
    [new Date(now).toISOString(), last.stored, last.userId],
  );
}

/** Moves a reader on to their next reminder and notes the notice that is about to go out. False when somebody else did,
 * or when another change of theirs is under way: it can be about this, and the next run is minutes away. */
async function claim(db: Db, due: Due, settings: StudySettings, notice: Notice | null, now: number): Promise<boolean> {
  const next = nextReminder(settings, now);
  const rows: unknown[] = await db.query(
    `WITH mine AS (
       UPDATE "StudySettings" SET remind_at = $3, options = options || $4::jsonb
        WHERE user_id = $1 AND remind_at = $2::timestamptz AND pg_try_advisory_xact_lock(hashtext('study'), $1)
       RETURNING user_id
     ) SELECT user_id FROM mine`,
    [
      due.userId,
      due.stored,
      sqlTime(next),
      JSON.stringify(notice ? { reminded: { at: now, inRow: notice.inRow } } : {}),
    ],
  );
  return rows.length > 0;
}

/** Looks at one reader whose time has come. True when a notice went out. `reader` is null for whoever should get none. */
async function visit(db: DataSource, due: Due, reader: User | null, now: number): Promise<boolean> {
  const settings = await loadStudySettings(db, due.userId);
  const onTime = reader !== null && isOnTime(settings, due.dueAt.getTime(), now);
  const notice = onTime ? await noticeFor(db, reader, settings, now) : null;
  if (!(await claim(db, due, settings, notice, now)) || !notice || !reader) return false;

  const { id, username, email } = reader;
  const { today } = notice;
  const campaign = `study-reminder-${studyDayIso(todayOf(settings, now))}`;
  await notify(
    reader,
    'study-reminder',
    { ...today },
    () => sendStudyReminderEmail({ userId: id, username, email, campaign, today }),
    { groupKey: NOTICE_KEY },
  );
  return true;
}

/** Sends the reminders whose hour has come. */
export async function sendDueReminders(db: DataSource, now = Date.now()): Promise<void> {
  const [site, email] = await Promise.all([
    isChannelEnabled('study-reminder', 'site'),
    isChannelEnabled('study-reminder', 'email'),
  ]);
  if (!site && !email) return;
  const reaches = (user: User) =>
    (site && acceptsSiteNotifications(user.preferences, 'study')) ||
    (email && acceptsProductEmails(user.preferences, 'study'));

  const started = performance.now();
  const inTime = () => performance.now() - started < SWEEP_MS;
  const done = { due: 0, sent: 0, failed: 0 };
  let last = { userId: 0, stored: '-infinity' };
  let batch = await dueReaders(db, now, last);
  while (batch.length > 0 && inTime()) {
    const users = await User.find({
      where: { id: In(batch.map((due) => due.userId)), banned: false, isActive: true, isVerified: true },
      select: { id: true, username: true, email: true, preferences: true, vocabularyRevision: true },
    });
    const readers = new Map(users.filter(reaches).map((user) => [user.id, user]));
    for (const due of batch) {
      if (!inTime()) break;
      done.due += 1;
      try {
        if (await visit(db, due, readers.get(due.userId) ?? null, now)) done.sent += 1;
      } catch (error) {
        // Nothing went out and their time is still due: the next run tries again.
        done.failed += 1;
        logger.error({ err: error, userId: due.userId }, 'Could not look at the study reminder of a reader');
      }
      last = due;
    }
    batch = await dueReaders(db, now, last);
  }
  if (done.due > 0) logger.info(done, 'study reminders sent');
}

/** The notice of today has done its work once the reader has studied: it does not go on asking from the bell. */
export async function settleReminder(db: Db, userId: number): Promise<void> {
  await db.query(
    `UPDATE "Notification" SET read_at = now() WHERE user_id = $1 AND group_key = '${NOTICE_KEY}' AND read_at IS NULL`,
    [userId],
  );
}

/** How the reminder stands, for its setting. Read again each time: the link in an email changes it too. */
export async function reminderState(db: DataSource, userId: number): Promise<ReminderState> {
  const [{ preferences }, settings, lastAnswer] = await Promise.all([
    User.findOneOrFail({ where: { id: userId }, select: { id: true, preferences: true } }),
    loadStudySettings(db, userId),
    lastAnswerAt(db, userId, Date.now()),
  ]);
  return {
    site: acceptsSiteNotifications(preferences, 'study'),
    email: acceptsProductEmails(preferences, 'study'),
    emails: acceptsProductEmails(preferences),
    quiet: unanswered(settings, lastAnswer) >= MAX_IN_ROW,
  };
}
