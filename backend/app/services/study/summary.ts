import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { estimateMinutes, type StudyPace, USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import type { DeckNumbers, StudyDeck, StudySummary } from '@brigadasos/nadeshiko-shared/studyApi';
import { Cache, createCacheNamespace } from '@lib/cache';
import { getSegmentImageUrl } from '@lib/utils/storage';
import { deckDone } from '@app/services/anki/deck/history';
import { hasPlus } from '@app/services/vocabulary/quota';
import { countInDecks } from './browse';
import { pickScenes } from './scenes';
import { sceneReader, type StudyReader, vocabularyOf } from './session';
import { todayOf, type StudySettings, dayOf, startOfDay } from './settings';
import { byDeck, loadDecks } from './decks';
import { loadSupply, newWordsOfEach, newWordsOn, newWordsToday } from './newWords';
import { describeSources } from './sources';
import { comesUp } from './cards';
import { decksWithLooks } from './own/looks';
import { COUNTED_IN_ANKI } from './theirAnki';
import {
  countsOf,
  type Day,
  isStopped,
  isStoppedNow,
  loadDay,
  newLeftIn,
  reviewsToday,
  roomForReviews,
  newLeftToday,
  newToday,
} from './waiting';

/** Answers that the usual pace is worth, before the reader has a history of their own. */
const USUAL_WEIGHT = 20;
/** The latest answers that are looked at for how fast a reader is. */
const PACE_ANSWERS = 1_000;

/** How fast this reader answers, from their latest answers with a time, given here or in another app, leaning on the
 * guess while there are few. */
export async function studyPace(db: DataSource, userId: number): Promise<StudyPace> {
  const rows: Array<{ state: number; answers: number; seconds: number; failed: number }> = await db.query(
    `SELECT CASE WHEN state_before = 3 THEN 1 ELSE state_before END AS state, count(*)::int AS answers,
            sum(duration_ms)::float8 / 1000 AS seconds, count(*) FILTER (WHERE rating = 1)::int AS failed
       FROM (SELECT state_before, duration_ms, rating, undone_at FROM "StudyReview"
              WHERE user_id = $1 ORDER BY reviewed_at DESC LIMIT ${PACE_ANSWERS}) latest
      WHERE undone_at IS NULL AND rating > 0 AND duration_ms > 0
      GROUP BY 1`,
    [userId],
  );
  const of = (state: number) => rows.find((row) => row.state === state) ?? { answers: 0, seconds: 0, failed: 0 };
  const blend = (state: number, guess: number, total: (row: { seconds: number; failed: number }) => number) => {
    const row = of(state);
    return (total(row) + guess * USUAL_WEIGHT) / (row.answers + USUAL_WEIGHT);
  };
  return {
    review: blend(2, USUAL_PACE.review, (row) => row.seconds),
    learning: blend(1, USUAL_PACE.learning, (row) => row.seconds),
    fresh: blend(0, USUAL_PACE.fresh, (row) => row.seconds),
    failed: blend(2, USUAL_PACE.failed, (row) => row.failed),
  };
}

/** The last days they studied that say what a usual day is, and how far back from the last one to look for them. */
const USUAL_DAYS = 10;
const USUAL_WITHIN_DAYS = 60;

/**
 * Reviews in a usual day of this reader: the middle one of the last days they studied before today, in Nadeshiko or in
 * the app their history came from. Null when they never had one.
 */
export async function usualDay(db: DataSource, userId: number, settings: StudySettings): Promise<number | null> {
  const reviews = `"StudyReview" WHERE user_id = $1 AND state_before = 2 AND rating > 0 AND undone_at IS NULL`;
  const [last]: Array<{ reviewed_at: Date }> = await db.query(
    `SELECT reviewed_at FROM ${reviews} AND reviewed_at < $2 ORDER BY reviewed_at DESC LIMIT 1`,
    [userId, startOfDay(settings, todayOf(settings))],
  );
  if (!last) return null;
  const end = dayOf(settings, last.reviewed_at.getTime()) + 1;
  const starts = Array.from({ length: USUAL_WITHIN_DAYS + 1 }, (_, i) =>
    startOfDay(settings, end - USUAL_WITHIN_DAYS + i),
  );
  const days: Array<{ cards: number }> = await db.query(
    `SELECT count(DISTINCT card_id)::int AS cards FROM ${reviews} AND reviewed_at >= $2 AND reviewed_at < $3
      GROUP BY width_bucket(reviewed_at, $4::timestamptz[])
      ORDER BY width_bucket(reviewed_at, $4::timestamptz[]) DESC LIMIT ${USUAL_DAYS}`,
    [userId, starts[0], starts.at(-1), starts],
  );
  const counts = days.map((day) => day.cards).sort((a, b) => a - b);
  return counts[Math.floor(counts.length / 2)] ?? null;
}

/** Whether so much piled up that a calm pace is better than all of it at once. Of what waits, today brings no more than
 * the most that its decks take in a day. */
async function hasPile(db: DataSource, userId: number, day: Day): Promise<boolean> {
  const { all: today } = reviewsToday(day);
  if (day.settings.options.catchUp || today < 50) return false;
  return today > 2 * ((await usualDay(db, userId, day.settings)) ?? 0);
}

/** How many of the latest answers the scene is looked for in. */
const SCENE_ANSWERS = 200;

/** The picture of the first of these scenes that anybody can have on their screen. */
async function pictureToShow(db: DataSource, segmentIds: readonly number[]): Promise<string | null> {
  if (segmentIds.length === 0) return null;
  const [scene]: Array<Parameters<typeof getSegmentImageUrl>[0]> = await db.query(
    `SELECT s.episode, s.media_id AS "mediaId", s.storage, s.hashed_id AS "hashedId",
            s.storage_base_path AS "storageBasePath"
       FROM "Segment" s JOIN "Media" m ON m.id = s.media_id
      WHERE s.id = ANY($1::int[]) AND s.status = 'ACTIVE' AND s.content_rating = 'SAFE'
        AND m.category IN ('ANIME', 'JDRAMA')
      ORDER BY array_position($1::int[], s.id) LIMIT 1`,
    [segmentIds],
  );
  return scene ? getSegmentImageUrl(scene) : null;
}

/** Of the last scene they studied. */
async function latestPicture(db: DataSource, userId: number): Promise<string | null> {
  const seen: Array<{ id: number }> = await db.query(
    `SELECT segment_id AS id FROM (SELECT segment_id, reviewed_at FROM "StudyReview"
              WHERE user_id = $1 ORDER BY reviewed_at DESC LIMIT ${SCENE_ANSWERS}) latest
      WHERE segment_id IS NOT NULL ORDER BY reviewed_at DESC`,
    [userId],
  );
  return pictureToShow(
    db,
    seen.map(({ id }) => id),
  );
}

const FIRST_PICTURES = createCacheNamespace('studyFirstPictures', 1_000);
const FIRST_PICTURE_MS = 3_600_000;
/** Words to look for a scene of: some have none. */
const FIRST_SCENE_WORDS = 5;

/** For who has not studied any scene here yet: one of the words they studied last in another app, saved, or will meet
 * first. */
async function firstPicture(db: DataSource, reader: StudyReader, next: readonly number[]): Promise<string | null> {
  const cards: Array<{ word_id: number }> = await db.query(
    `SELECT word_id FROM "StudyCard" WHERE user_id = $1 AND kind = 0 AND removed_at IS NULL
      ORDER BY last_review_at DESC NULLS LAST, id LIMIT ${FIRST_SCENE_WORDS}`,
    [reader.id],
  );
  const words =
    cards.length > 0 ? cards.map((card) => card.word_id) : next.filter((id) => id > 0).slice(0, FIRST_SCENE_WORDS);
  if (words.length === 0) return null;
  try {
    const { picture } = await Cache.getOrCompute(
      FIRST_PICTURES,
      `${reader.id}:${words}`,
      FIRST_PICTURE_MS,
      async () => {
        const requests = words.map((wordId) => ({ key: String(wordId), wordId, seed: wordId, count: 3 }));
        const found = await pickScenes(db, requests, await sceneReader(db, reader));
        const scenes = words.flatMap((wordId) => found.get(String(wordId)) ?? []);
        const ids: Array<{ id: number }> = await db.query(
          `SELECT s.id FROM unnest($1::varchar[]) WITH ORDINALITY AS o(public_id, place)
           JOIN "Segment" s ON s.public_id = o.public_id ORDER BY o.place`,
          [scenes.map(({ segment }) => segment.publicId)],
        );
        // None is an answer to keep too.
        const chosen = ids.map(({ id }) => id);
        return { picture: await pictureToShow(db, chosen) };
      },
    );
    return picture;
  } catch (error) {
    // The page is as useful without a picture.
    logger.warn({ err: error }, 'Could not find a picture for the home page');
    return null;
  }
}

/** Of the last scene they studied, or of one that fits for who has not studied any here. */
export async function pictureFor(
  db: DataSource,
  reader: StudyReader,
  { from: { words, next } }: Pick<StudyWaiting, 'from'>,
): Promise<string | null> {
  const coming = [...words, ...next].map(({ wordId }) => wordId);
  return (await latestPicture(db, reader.id)) ?? firstPicture(db, reader, coming);
}

/** What each deck does when no catch-up is going on. */
const withoutCatchUp = ({ settings, decks }: Pick<Day, 'settings' | 'decks'>) =>
  byDeck({ ...settings, options: { ...settings.options, catchUp: null } }, decks);

/** The reviews of tomorrow, with the ones that do not fit in today, and the decks where they are so many that they stop the
 * new words. */
function reviewsTomorrow(day: Day, today: ReturnType<typeof reviewsToday>) {
  const { settings, by, waiting } = day;
  const { catchUp } = settings.options;
  const waits = waiting.all.reviews - today.all + waiting.all.reviewsTomorrow;
  // A catch-up ends on the day that everything fits.
  const goesOn = catchUp !== null && waits > catchUp.perDay;
  const own = goesOn ? by : withoutCatchUp(day);
  const waitsIn = (deckId: number | null) =>
    waiting.of(deckId).reviews - today.of(deckId) + waiting.of(deckId).reviewsTomorrow;
  const comesIn = (deckId: number | null) =>
    Math.min(waitsIn(deckId), roomForReviews(own.settingsOf(deckId), null, false));
  const reviews = goesOn ? catchUp.perDay : waiting.decks.reduce<number>((sum, deckId) => sum + comesIn(deckId), 0);
  return {
    by: own,
    due: waiting.all.learningTomorrow + reviews,
    willStop: (deckId: number | null) =>
      isStopped(own.settingsOf(deckId), {
        learning: waiting.of(deckId).learningTomorrow,
        reviews: waitsIn(deckId),
        canWait: waitsIn(deckId) - comesIn(deckId),
      }),
  };
}

/** What waits, which everything about the reader's day starts from. */
async function whatWaits(db: DataSource, reader: StudyReader, settings: StudySettings) {
  const [vocabulary, decks] = await Promise.all([vocabularyOf(db, reader), loadDecks(db, reader.id)]);
  const day = await loadDay(db, reader.id, settings, decks);
  const [supply, pace, [all]] = await Promise.all([
    loadSupply(db, reader, vocabulary, day, { days: 2 }),
    studyPace(db, reader.id),
    db.query(
      `SELECT count(*)::int AS cards, min(due_at) FILTER (WHERE active AND state <> 0 AND due_at > now()) AS next
         FROM (SELECT state, due_at, ${comesUp(settings)} AS active FROM "StudyCard" c
                WHERE user_id = $1 AND removed_at IS NULL) card`,
      [reader.id],
    ) as Promise<Array<{ cards: number; next: Date | null }>>,
  ]);
  const each = await newWordsOfEach(supply, day);
  const words = await newWordsToday(supply, day);
  const today = reviewsToday(day);
  const tomorrow = reviewsTomorrow(day, today);
  const next = await newWordsOn(supply, { by: tomorrow.by, decks }, todayOf(settings) + 1, tomorrow.willStop);
  const counts = countsOf(day, words.length);
  const { waiting } = day;
  return {
    day: todayOf(settings),
    counts,
    minutes: estimateMinutes(pace, counts.due + counts.later, words.length),
    behind: (await hasPile(db, reader.id, day)) ? { waiting: waiting.all.reviews } : null,
    tomorrow: { due: tomorrow.due, fresh: next.length },
    ahead: reviewsToday(day, true).all - today.all,
    nextDueAt: counts.due > 0 ? null : (all?.next?.getTime() ?? null),
    cards: all?.cards ?? 0,
    /** What it all comes from, for whoever says more of it. */
    from: { vocabulary, day, pace, words, each, next, supply },
  };
}

type StudyWaiting = Awaited<ReturnType<typeof whatWaits>>;

/** The part of the start page that says what waits, for whoever shows only that. */
export const studyWaiting = whatWaits;

function numbersOf(
  day: Day,
  pace: StudyPace,
  each: ReadonlyMap<number | null, number>,
  reviews: ReturnType<typeof reviewsToday>,
  deckId: number,
): DeckNumbers {
  const { learning: now, later } = day.waiting.of(deckId);
  const fresh = each.get(deckId) ?? 0;
  const [learning, due] = [now + later, reviews.of(deckId)];
  return { fresh, learning, due, minutes: estimateMinutes(pace, learning + due, fresh) };
}

export async function studySummary(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
): Promise<StudySummary> {
  const { from, ...waits } = await whatWaits(db, reader, settings);
  const { vocabulary, day, pace, each, next, supply } = from;
  const [plus, sources, cards, withLooks, inAnki, [today], [first]] = await Promise.all([
    hasPlus(reader),
    describeSources(db, reader, vocabulary),
    countInDecks(db, reader.id, settings),
    decksWithLooks(db, reader.id),
    deckDone(db, reader.id, settings).then((days) => ({
      today: days.find((done) => done.day === waits.day),
      since: days.filter(({ answers }) => answers > 0).map((done) => done.day),
    })),
    db.query(
      `SELECT count(*)::int AS answers, count(DISTINCT c.word_id) FILTER (WHERE c.word_id > 0)::int AS words,
              (COALESCE(sum(r.duration_ms), 0) / 1000.0)::float8 AS seconds
         FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
        WHERE r.user_id = $1 AND r.reviewed_at >= $2 AND r.undone_at IS NULL AND r.forgotten_at IS NULL AND r.rating > 0
          AND NOT ${COUNTED_IN_ANKI}`,
      [reader.id, startOfDay(settings, waits.day)],
    ) as Promise<Array<StudySummary['today']>>,
    db.query(
      `SELECT reviewed_at AS at FROM "StudyReview" WHERE user_id = $1 AND undone_at IS NULL AND forgotten_at IS NULL
          AND rating > 0 ORDER BY reviewed_at LIMIT 1`,
      [reader.id],
    ) as Promise<Array<{ at: Date }>>,
  ]);
  const reviews = reviewsToday(day);
  // What tomorrow has already taken could be asked for today too.
  const hasMore = new Set<number>();
  for (const { id } of day.decks) {
    if (next.some(({ deckId }) => deckId === id) || (await supply.take(id, 1)).length > 0) hasMore.add(id);
  }
  const decks = day.decks.map(
    ({ id, name, own, ankiDeckId }): StudyDeck => ({
      id,
      name,
      today: numbersOf(day, pace, each, reviews, id),
      ...(cards.get(id) ?? { cards: 0, known: 0 }),
      anki: ankiDeckId,
      looks: withLooks.has(id),
      more: hasMore.has(id) && !isStoppedNow(day, id),
      settings: own,
      sources: sources.filter((source) => source.deck === id).map(({ deck: _deck, ...source }) => source),
    }),
  );
  const newWait = () => {
    const usual = { ...day, by: withoutCatchUp(day) };
    let waits: StudySummary['newWait'] = null;
    for (const { id } of day.decks) {
      if (!isStoppedNow(day, id) || newLeftIn(usual, id) === 0 || !hasMore.has(id)) continue;
      const { catchUp, pauseNewAbove } = day.by.settingsOf(id).options;
      // A catch-up is over too on the day that everything fits.
      if (catchUp === null && pauseNewAbove !== 'day') return 'fewer';
      waits = 'day';
    }
    return waits;
  };
  const extraLeft = () => {
    const plain = { ...settings, options: { ...settings.options, extraNew: null } };
    const usual = { ...day, settings: plain, by: byDeck(plain, day.decks) };
    const inEach = [...each].reduce((sum, [id, words]) => sum + Math.min(words, newToday(usual, id)), 0);
    return Math.max(0, waits.counts.newLeft - Math.min(inEach, newLeftToday(usual)));
  };
  const begun = [...inAnki.since, ...(first ? [dayOf(settings, first.at.getTime())] : [])];
  return {
    ...waits,
    plus,
    pace,
    decks,
    saved: day.waiting.all.saved,
    more: decks.some(({ more }) => more),
    newWait: newWait(),
    extraLeft: extraLeft(),
    today: {
      answers: (today?.answers ?? 0) + (inAnki.today?.answers ?? 0),
      words: (today?.words ?? 0) + (inAnki.today?.words ?? 0),
      seconds: Math.round((today?.seconds ?? 0) + (inAnki.today?.minutes ?? 0) * 60),
    },
    known: vocabulary.knownSet.size,
    since: begun.length > 0 ? Math.min(waits.day, ...begun) : null,
  };
}
