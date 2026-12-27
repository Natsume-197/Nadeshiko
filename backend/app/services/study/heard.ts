import type { DataSource } from 'typeorm';
import { type CardsLeft, countCards } from '@brigadasos/nadeshiko-shared/study';
import type { StudySourceTarget } from '@brigadasos/nadeshiko-shared/studyApi';
import { NotFoundError } from '@app/errors';
import { episodeTimeline } from '@app/services/media/titleInsights';
import { CARD_COLUMNS, loadDayLoad, scheduleOfRow, type StudyCardRow } from './cards';
import { changeStudy, type Db } from './db';
import { loadDecks, ownSettings } from './decks';
import { completeCards, sceneReader, slotOf, wordsOf, type StudyReader, type StudySessionCard } from './session';
import type { StudySettings } from './settings';
import { findTarget, showWords } from './sources';
import { spokenWord } from './spokenWords';

/** After watching an episode: the reader says so, and goes over the words of theirs they have just heard in it. It is kept
 * as a source of no deck, which gives no new words. */

/** Days that an episode is still the one they have just watched. */
const WATCHED_DAYS = 30;

/** Their cards of these words that have not come up since they watched it. */
const HEARD = `"StudyCard" c
  WHERE c.user_id = $1 AND c.kind = 0 AND c.state <> 0 AND c.word_id = ANY($2::int[])
    AND c.suspended_at IS NULL AND c.removed_at IS NULL AND (c.last_review_at IS NULL OR c.last_review_at < $3)`;

interface WatchedEpisode {
  mediaId: number;
  episode: number;
  at: Date;
}

async function loadWatched(db: Db, userId: number, id: number): Promise<WatchedEpisode> {
  const [watched]: WatchedEpisode[] = await db.query(
    `SELECT media_id AS "mediaId", episode, watched_at AS at FROM "StudySource"
      WHERE user_id = $1 AND id = $2 AND watched_at IS NOT NULL`,
    [userId, id],
  );
  if (!watched) throw new NotFoundError('Watched episode not found');
  return watched;
}

/** The next words of an episode, in the order they are said, each with its line from there. */
export async function nextHeardCards(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
  options: { source: number; have: readonly string[]; limit: number; locale: 'en' | 'es' },
): Promise<{
  cards: StudySessionCard[];
  more: number;
  moreByKind: CardsLeft;
  decks: ReturnType<typeof ownSettings>;
  load: Array<[number, number]>;
}> {
  const { have, limit, locale } = options;
  const { at, ...within } = await loadWatched(db, reader.id, options.source);
  const [timeline, { ids }, context, load, decks] = await Promise.all([
    episodeTimeline(within.mediaId, within.episode),
    showWords(db, within),
    sceneReader(db, reader),
    loadDayLoad(db, reader.id, settings, 120),
    loadDecks(db, reader.id),
  ]);
  const said = new Map<number, number>();
  for (const id of timeline.ids) if (!said.has(spokenWord(id))) said.set(spokenWord(id), said.size);
  const held = new Set(wordsOf(have));
  const rows: StudyCardRow[] = await db.query(`SELECT ${CARD_COLUMNS} FROM ${HEARD}`, [
    reader.id,
    ids.filter((id) => !held.has(id)),
    at.toISOString(),
  ]);
  rows.sort((a, b) => (said.get(a.word_id) ?? 0) - (said.get(b.word_id) ?? 0));
  const cards = await completeCards(db, rows.slice(0, limit).map(slotOf), context, locale, { within });
  const after = rows.slice(limit);
  const left = { more: after.length, moreByKind: countCards(after.map(scheduleOfRow)) };
  return { cards, ...left, decks: ownSettings(decks), load: [...load] };
}

/** Says that the reader watched an episode now, and how many of their words there are to go over. Said twice, it is still
 * the first time: what they went over since then does not come again. */
export async function watchEpisode(
  dataSource: DataSource,
  userId: number,
  target: Extract<StudySourceTarget, { kind: 'episode' }>,
): Promise<{ id: number; heard: number }> {
  const { media_id: mediaId, episode } = await findTarget(dataSource, userId, target);
  const id = await changeStudy(dataSource, userId, async (db) => {
    const [known]: [Array<{ id: number }>] = await db.query(
      `UPDATE "StudySource"
          SET watched_at = CASE WHEN watched_at > now() - make_interval(days => $4) THEN watched_at ELSE now() END
        WHERE user_id = $1 AND media_id = $2 AND episode = $3 AND watched_at IS NOT NULL RETURNING id`,
      [userId, mediaId, episode, WATCHED_DAYS],
    );
    if (known[0]) return known[0].id;
    const [made]: Array<{ id: number }> = await db.query(
      `INSERT INTO "StudySource" (user_id, kind, media_id, episode, active, watched_at)
       VALUES ($1, 'episode', $2, $3, false, now()) RETURNING id`,
      [userId, mediaId, episode],
    );
    return made?.id ?? 0;
  });
  const { at, ...within } = await loadWatched(dataSource, userId, id);
  const { ids } = await showWords(dataSource, within);
  const [row]: Array<{ words: number }> = await dataSource.query(`SELECT count(*)::int AS words FROM ${HEARD}`, [
    userId,
    ids,
    at.toISOString(),
  ]);
  return { id, heard: row?.words ?? 0 };
}
