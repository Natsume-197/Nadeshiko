import {
  applyReview,
  countCards,
  countsEachAnswer,
  dealCards,
  isSlipping,
  parseStudyCardKey,
  RATING_FAILED,
  SESSION_BATCH_SIZE,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { rulesIn, settingsIn } from '@brigadasos/nadeshiko-shared/studyApi';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { shownScene, type StudyAhead, type StudyAnswer, type StudyCard, type StudySession } from '~/utils/study';
import { earlyFor } from '~/utils/studyDecks';
import { offlineReader, STUDY_CACHES } from '~/utils/studyDevice';
import { StudyOutbox } from '~/utils/studyQueue';
import { eachOf } from '@brigadasos/nadeshiko-shared/eachOf';

/**
 * Reviewing without a connection. A device with this on keeps the cards of the next days whole, with their pictures and
 * their sound, and deals them by itself while the server is out of reach. What is kept is never changed by an answer:
 * where a card is by now comes out of the answers given here since, until newer cards take their place.
 *
 * Everything lives in one cache of the browser per reader, and none of it is their session or their email.
 */

const PLAN_URL = '/nd-study-days';
/** `modules/study-offline/worker.js` reads it. */
const LOOK_URL = '/nd-study-look';
const DOWNLOADS_AT_ONCE = 4;

export interface OfflinePlan extends StudyAhead {
  reader: number;
  /** The language of the meanings. */
  locale: 'en' | 'es';
  /** The server's clock, against this device's. */
  clock: number;
  /** What the reader had and wanted when they came: see `refresh` in `useOfflineStudy`. */
  seen?: string;
}

const cacheOf = (reader: number) => caches.open(`${STUDY_CACHES}:${reader}`);

/** The cards this device keeps, or null: it keeps none, or the browser has let go of them. */
export async function loadPlan(): Promise<OfflinePlan | null> {
  const reader = offlineReader();
  if (!reader) return null;
  try {
    const kept = await (await cacheOf(reader)).match(PLAN_URL);
    return kept ? ((await kept.json()) as OfflinePlan) : null;
  } catch {
    return null;
  }
}

/** What this device has for a reader while the server is out of reach: cards to review now, none left, or nothing. */
export async function keptFor(reader: number): Promise<'cards' | 'none' | null> {
  const plan = offlineReader() === reader ? await loadPlan() : null;
  if (!plan) return null;
  const hand = dealPlan(plan, new StudyOutbox(reader).given(), Date.now() + plan.clock, [], 1);
  return hand.cards.length > 0 ? 'cards' : 'none';
}

export async function savePlan(plan: OfflinePlan): Promise<void> {
  await (await cacheOf(plan.reader)).put(PLAN_URL, new Response(JSON.stringify(plan)));
}

/** Leaves <html> as it is now for the page that opens without a connection: it starts with the reader's own colours. */
export async function keepLook(reader: number): Promise<void> {
  const look = (document.documentElement.cloneNode() as HTMLElement).outerHTML.replace('</html>', '');
  await (await cacheOf(reader)).put(LOOK_URL, new Response(look));
}

/** Makes the pages under `/study` open without a connection, from when this ends. Only a deployed site can. */
export async function keepOfflinePage(studyPath: string): Promise<void> {
  if (import.meta.dev || !('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.register('/study-sw.js', { scope: studyPath });
  const worker = registration.installing ?? registration.waiting;
  // With one of an earlier deploy at work, the new one can take its time.
  if (registration.active || !worker) return;
  await new Promise<void>((resolve, reject) => {
    const look = () => {
      if (worker.state === 'activated') resolve();
      if (worker.state === 'redundant') reject(new Error('The study page could not be kept'));
    };
    worker.addEventListener('statechange', look);
    look();
  });
}

/** What a card shows and plays. */
function mediaOf(card: StudyCard): string[] {
  const { picture, sound } = shownScene(card) ?? {};
  return [picture, sound, card.wordSound, ...(card.word.pitch ?? []).map((one) => one.audioUrl)].filter(
    (url) => typeof url === 'string' && url !== '',
  ) as string[];
}
/** What a file is kept as. The address of one of the reader's own is another every day, all but the name that ends it. */
const keyOf = (url: string): string =>
  new URL(url.replace(/^\/d\/own\.[^/]*\//, '/d/own/'), window.location.origin).href;

/** Brings what these cards show and drops what no card shows any more. `onCard` hears how many cards are whole. */
export async function keepMedia(plan: OfflinePlan, onCard: (whole: number) => void) {
  const cache = await cacheOf(plan.reader);
  const wanted = new Set(plan.cards.flatMap(mediaOf).map(keyOf));
  /** Here already, or on its way: cards share the sound of a word. */
  const brought = new Map<string, Promise<void>>();
  for (const { url } of await cache.keys()) {
    if (wanted.has(url)) brought.set(url, Promise.resolve());
    else if (!url.endsWith(PLAN_URL) && !url.endsWith(LOOK_URL)) await cache.delete(url);
  }
  async function download(url: string): Promise<void> {
    try {
      // Readable, so that what is missing or cut short is not kept as if it were there.
      const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (response.ok) await cache.put(keyOf(url), response);
    } catch (error) {
      if (!navigator.onLine || (error as Error).name === 'QuotaExceededError') throw error;
    }
  }
  const bring = (url: string) => {
    const key = keyOf(url);
    const coming = brought.get(key) ?? download(url);
    brought.set(key, coming);
    return coming;
  };
  let whole = 0;
  await eachOf(plan.cards, DOWNLOADS_AT_ONCE, async (card) => {
    await Promise.all(mediaOf(card).map(bring));
    onCard(++whole);
  });
}

/** Bytes this device gives to the cards. */
export async function keptBytes(reader: number): Promise<number> {
  const kept = await (await cacheOf(reader)).matchAll();
  return kept.reduce((sum, response) => sum + (Number(response.headers.get('content-length')) || 0), 0);
}

/** The card with what it shows taken from this device. `urls` collects what has to be let go of afterwards. */
export async function withKeptMedia(reader: number, card: StudyCard, urls: string[]): Promise<StudyCard> {
  const cache = await cacheOf(reader);
  const local = async <T extends string | null | undefined>(url: T): Promise<T | string> => {
    const kept = url ? await cache.match(keyOf(url)) : undefined;
    if (!kept) return url;
    urls.push(URL.createObjectURL(await kept.blob()));
    return urls.at(-1) as string;
  };
  const { scene, own, word } = card;
  const pitch = await Promise.all(
    (word.pitch ?? []).map(async (one) => ({ ...one, audioUrl: await local(one.audioUrl) })),
  );
  const here = { ...card, word: { ...word, pitch }, wordSound: await local(card.wordSound) };
  if (own) return { ...here, own: { ...own, picture: await local(own.picture), sound: await local(own.sound) } };
  if (!scene) return here;
  const { urls: media } = scene.segment;
  const [imageUrl, audioUrl] = await Promise.all([local(media.imageUrl), local(media.audioUrl)]);
  const segment = { ...scene.segment, urls: { ...media, imageUrl, audioUrl } };
  return { ...here, scene: { ...scene, segment } };
}

/**
 * What the server would give now, as far as this device can tell: the kept cards, moved on by the `answers` given here
 * since, and no more a day than there is room for. `have` are the cards already on the page.
 */
export function dealPlan(
  plan: OfflinePlan,
  answers: readonly StudyAnswer[],
  now: number,
  have: readonly string[] = [],
  limit = SESSION_BATCH_SIZE,
): StudySession {
  const { rules, settings } = plan;
  const dayOf = (at: number) => studyDayOf(at, rules.timeZone, rules.dayStartHour);
  const today = dayOf(now);
  const { slipAt, newPlace } = settings.options;
  const own = new Map(plan.decks.map((deck) => [deck.id, deck.settings]));
  const ownOf = (deck: number | null) => own.get(deck ?? 0) ?? {};
  const optionsOf = (deck: number | null) => settingsIn(settings, ownOf(deck)).options;
  const deckOf = new Map(plan.cards.map((card) => [card.key, card.deck]));
  const load = new Map(plan.load);
  const schedules = new Map(plan.cards.map((card) => [card.key, card.schedule]));
  /** Failures of each card on the last day it had any. */
  const failures = new Map(plan.cards.map((card) => [card.key, { day: plan.today, times: card.failed }]));
  const failedOn = (key: string, day: number) => {
    const last = failures.get(key);
    return last?.day === day ? last.times : 0;
  };
  /** The words that an answer paused, with their card by ear. */
  const paused = new Set<string>();
  const wordAndReading = (key: string) => {
    const { wordId, reading } = parseStudyCardKey(key) ?? {};
    return `${wordId}:${reading}`;
  };
  /** The answers of today, with what their cards were before each one. */
  const done: Array<{ key: string; deck: number | null; state: StudySchedule['state'] }> = [];
  for (const { key, rating, reviewedAt } of [...answers].sort((a, b) => a.reviewedAt - b.reviewedAt)) {
    const before = schedules.get(key);
    // One that the kept card has behind it already.
    if (!before || reviewedAt <= (before.lastReviewAt ?? 0)) continue;
    const day = dayOf(reviewedAt);
    const deck = deckOf.get(key) ?? null;
    if (day === today) done.push({ key, deck, state: before.state });
    const failed = failedOn(key, day);
    const after = applyReview(before, rating, reviewedAt, {
      rules: rulesIn(rules, ownOf(deck)),
      seed: key,
      load: (d) => load.get(d) ?? 0,
      failed,
    });
    if (rating === RATING_FAILED) failures.set(key, { day, times: failed + 1 });
    if (after.state === 'review') load.set(dayOf(after.dueAt), (load.get(dayOf(after.dueAt)) ?? 0) + 1);
    if (optionsOf(deck).slipPause && after.lapses > before.lapses && isSlipping(after.lapses, slipAt)) paused.add(key);
    schedules.set(key, after);
  }
  const pausedWords = new Set([...paused].filter((key) => key.endsWith(':reading')).map(wordAndReading));

  const wordOf = (key: string) => parseStudyCardKey(key)?.wordId;
  const held = new Set(have.map(wordOf));
  const cards = plan.cards.flatMap(({ day, ...card }) => {
    const { key } = card;
    if (day > today || paused.has(key) || (card.byEar && pausedWords.has(wordAndReading(key)))) return [];
    const schedule = schedules.get(key) as StudySchedule;
    return [{ ...card, schedule, slipping: false, failed: failedOn(key, today), kept: true as const }];
  });
  const early = earlyFor(settings);
  const isDue = ({ schedule: { state, dueAt } }: StudyCard) =>
    state === 'new' || dueAt <= (state === 'review' ? now : now + early);
  const isBegun = ({ schedule }: StudyCard) => dayOf(schedule.lastReviewAt ?? 0) === today;
  /** Words that are read today: their cards by ear wait for another day, but for the ones begun already. */
  const read = new Set(
    cards.filter((card) => !card.byEar && (isDue(card) || isBegun(card))).map((card) => wordOf(card.key)),
  );
  const waiting = cards.filter((card) => isDue(card) && (!card.byEar || isBegun(card) || !read.has(wordOf(card.key))));
  const isHeld = (card: StudyCard) => held.has(wordOf(card.key));
  /** As many of these as today still takes in each place, counting the ones on the page. */
  function roomFor(cards: StudyCard[], placeOf: (card: StudyCard) => number, roomIn: (place: number) => number) {
    const left = new Map<number, number>();
    const take = (card: StudyCard) => {
      const place = placeOf(card);
      const room = left.get(place) ?? roomIn(place);
      left.set(place, room - 1);
      return room > 0;
    };
    for (const card of cards.filter(isHeld)) take(card);
    return cards.filter((card) => !isHeld(card) && take(card));
  }
  // After the last day that it knows of there are no new words, and all that is due comes.
  const { rooms, fresh: news }: Pick<StudyAhead['days'][number], 'rooms' | 'fresh'> = plan.days.find(
    ({ day }) => day === today,
  ) ?? { rooms: {}, fresh: {} };
  const deckPlace = ({ deck }: { deck: number | null }) => deck ?? 0;
  /** Where a review takes its place: in its deck or, while they catch up, among all of them. */
  const placeOf = 0 in rooms ? () => 0 : deckPlace;
  /** The answers of today to words learned before, which count as many times as the deck says. */
  const answered = (place: number) =>
    done.filter((one) => placeOf(one) === place && (one.state === 'review' || one.state === 'relearning')).length;
  const reviewed = (place: number) =>
    new Set(done.filter((one) => placeOf(one) === place && one.state === 'review').map(({ key }) => key)).size;
  /** The words failed that come back today: each has its place kept. */
  const again = (place: number) =>
    cards.filter(
      (card) => placeOf(card) === place && card.schedule.state === 'relearning' && dayOf(card.schedule.dueAt) <= today,
    ).length;
  const started = (deck: number) => done.filter((one) => deckPlace(one) === deck && one.state === 'new').length;
  const countsEach = (place: number) => countsEachAnswer(optionsOf(place));

  /** The cards that were done today by the time of the plan, and since. */
  const isBack = ({ state, dueAt }: StudySchedule) => state !== 'review' && dayOf(dueAt) <= today;
  const doneSince = new Set(
    done.flatMap(({ key }) => (paused.has(key) || !isBack(schedules.get(key) as StudySchedule) ? [key] : [])),
  ).size;
  const doneBefore = plan.today === today ? Object.values(plan.done ?? {}).reduce((sum, cards) => sum + cards, 0) : 0;

  const inState = (...states: Array<StudySchedule['state']>) =>
    waiting.filter((card) => states.includes(card.schedule.state));
  const learning = inState('learning', 'relearning')
    .filter((card) => !isHeld(card))
    .sort((a, b) => a.schedule.dueAt - b.schedule.dueAt);
  const reviews = roomFor(inState('review'), placeOf, (place) => {
    const taken = countsEach(place) ? answered(place) + again(place) : reviewed(place);
    return (rooms[place] ?? Number.POSITIVE_INFINITY) - taken;
  });
  /** Whether so many cards of a deck wait that it gives no new words. The plan only knew of the ones of each day, and the
   * days before may have left some. */
  const isStopped = (deck: number) => {
    const { pauseNewAbove } = optionsOf(deck);
    if (pauseNewAbove === 'day') {
      return inState('review').some((card) => deckPlace(card) === deck && !isHeld(card) && !reviews.includes(card));
    }
    const wait = waiting.filter((card) => deckPlace(card) === deck && card.schedule.state !== 'new').length;
    return pauseNewAbove > 0 && wait > pauseNewAbove;
  };
  const fresh = roomFor(inState('new'), deckPlace, (deck) => (isStopped(deck) ? 0 : (news[deck] ?? 0) - started(deck)));

  // Match the online queue: a reading and a writing prompt for one word
  // cannot share a hand, since either would give away the other.
  const dealt = new Set<number>();
  const hand = [...learning, ...dealCards(reviews, fresh, newPlace)].filter(({ key }) => {
    const id = wordOf(key);
    if (id === undefined) return true;
    if (dealt.has(id)) return false;
    dealt.add(id);
    return true;
  });
  const after = hand.slice(limit);
  return {
    cards: hand.slice(0, limit),
    more: after.length,
    moreByKind: countCards(after.map((card) => card.schedule)),
    done: doneBefore + doneSince,
    rooms: Object.fromEntries(
      Object.entries(rooms).flatMap(([id, room]) => {
        const deck = Number(id);
        const more = after.filter((card) => card.deck === deck && card.schedule.state === 'review').length;
        return countsEach(deck) ? [[deck, { free: Math.max(0, room - answered(deck)), more }]] : [];
      }),
    ),
    counts: {
      due: learning.length + reviews.length,
      learning: learning.length,
      later: 0,
      canWait: 0,
      newLeft: fresh.length,
      newDone: done.filter(({ state }) => state === 'new').length,
      earLeft: 0,
    },
    decks: plan.decks,
    load: [...load],
    settings,
    rules,
    today,
    now,
  };
}
