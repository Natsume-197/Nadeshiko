import type { DataSource } from 'typeorm';
import type { StudyRounds, StudyRoundsState } from '@brigadasos/nadeshiko-shared/studyApi';
import { studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { InvalidRequestError } from '@app/errors';
import { deckWaiting } from '@app/services/anki/deck/choice';
import type { Db } from './db';
import type { StudyReader } from './session';
import { dayOf, loadStudySettings, startOfDay, todayOf, updateStudySettings, type StudySettings } from './settings';
import { studyWaiting } from './summary';
import { KEPT_HERE, TAKEN_IN_ANKI, THEIR_DECKS } from './theirAnki';

/**
 * The cards of a day in rounds, so that they don't have to be done all at once (from AnkiDose, an add-on for Anki). Only
 * what the reader asked for is stored: how many cards each round has comes from what was done and what is left, in the
 * page (`studyRounds.ts` there), so nothing has to be put right when the day changes under it.
 */

const MINUTE = 60_000;

/** Seconds a card takes who has nothing to do now. */
const USUAL_PACE = 10;

export type RoundsAsked = Pick<StudyRounds, 'every' | 'cards' | 'late'> & { minutes: number };

/** When each card got its first answer of its study day, from `from` to `until`, here or in their Anki. Of one that was
 * answered there several times only the last is known. */
async function doneBetween(
  db: Db,
  userId: number,
  settings: StudySettings,
  { from, until }: { from: number; until: number },
): Promise<number[]> {
  const rows: Array<{ at: Date }> = await db.query(
    `WITH here AS (
       SELECT card_id, min(reviewed_at) AS at FROM "AnkiReview" a
        WHERE user_id = $1 AND reviewed_at >= $2 AND undone_at IS NULL AND refused IS NULL AND NOT ${KEPT_HERE}
        GROUP BY card_id
     )
     SELECT at FROM (
       SELECT min(r.reviewed_at) AS at FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
        WHERE r.user_id = $1 AND r.reviewed_at >= $2 AND r.undone_at IS NULL AND r.rating > 0
          AND r.state_before IN (0, 2) AND NOT ${TAKEN_IN_ANKI}
        GROUP BY r.card_id
       UNION ALL SELECT at FROM here
       UNION ALL
       SELECT last_review_at FROM "AnkiEntry" e
        WHERE deck_id IN ${THEIR_DECKS} AND last_review_at >= $2 AND NOT EXISTS (SELECT 1 FROM here WHERE here.card_id = e.card_id)
     ) done
     WHERE at >= $3 AND at < $4 ORDER BY at`,
    [userId, startOfDay(settings, dayOf(settings, from)), new Date(from), new Date(until)],
  );
  return rows.map(({ at }) => at.getTime());
}

/** The rounds of today, if there are any. */
function roundsToday(settings: StudySettings, now: number): StudyRounds | null {
  const { rounds } = settings.options;
  return rounds && dayOf(settings, rounds.from) === todayOf(settings, now) ? rounds : null;
}

const endOf = ({ until, extra }: StudyRounds): number => extra?.until ?? until;

/** How the rounds of today go, or what there would be to do in them. */
export async function roundsState(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
  now = Date.now(),
): Promise<StudyRoundsState> {
  const saved = settings.options.rounds;
  const rounds = roundsToday(settings, now);
  const [here, inAnki, times] = await Promise.all([
    studyWaiting(db, reader, settings),
    deckWaiting(db, reader.id),
    saved
      ? doneBetween(db, reader.id, settings, { from: saved.from, until: rounds ? now + MINUTE : endOf(saved) })
      : [],
  ]);
  const { newLeft, earLeft = 0, due, learning } = here.counts;
  const cards = newLeft + earLeft + due + inAnki.fresh + inAnki.due;
  return {
    rounds,
    times: rounds ? times : [],
    left: cards - learning - inAnki.learning,
    pace: cards > 0 ? ((here.minutes + inAnki.minutes) * 60) / cards : USUAL_PACE,
    last:
      saved && !rounds
        ? {
            day: dayOf(settings, saved.from),
            done: times.length,
            minutes: Math.round((endOf(saved) - saved.from) / MINUTE),
            every: saved.every,
            late: saved.late,
          }
        : null,
    now,
  };
}

/** `minutes` from now, or the end of the study day if that is before: another one brings other cards. */
const endAfter = (settings: StudySettings, minutes: number, now: number): number =>
  Math.min(now + minutes * MINUTE, studyDayStart(todayOf(settings, now) + 1, settings.timeZone, settings.dayStartHour));

/** Puts today in rounds from now on, in place of the ones there were. */
export async function startRounds(
  db: DataSource,
  userId: number,
  { minutes, ...asked }: RoundsAsked,
  now = Date.now(),
): Promise<StudySettings> {
  return updateStudySettings(db, userId, (settings) => ({
    options: { rounds: { ...asked, from: now, until: endAfter(settings, minutes, now), extra: null } },
  }));
}

/** More time for what is left, once the rounds are over. */
export async function extendRounds(
  db: DataSource,
  userId: number,
  minutes: number,
  now = Date.now(),
): Promise<StudySettings> {
  return updateStudySettings(db, userId, (settings) => {
    const rounds = roundsToday(settings, now);
    if (!rounds || now < rounds.until) throw new InvalidRequestError('No rounds to extend');
    const extra = { from: rounds.extra?.from ?? now, until: endAfter(settings, minutes, now) };
    return { options: { rounds: { ...rounds, extra } } };
  });
}

/** The day is one again. */
export async function endRounds(db: DataSource, userId: number): Promise<void> {
  if ((await loadStudySettings(db, userId)).options.rounds === null) return;
  await updateStudySettings(db, userId, { options: { rounds: null } });
}
