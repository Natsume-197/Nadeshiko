// @vitest-environment happy-dom
import { applyReview } from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { stubCaches } from '../../test/browser-caches';
import {
  cardOfTheirs,
  DAY,
  NOON,
  reviewSchedule,
  RULES,
  schedule,
  settings,
  studyCard,
} from '../../test/study-fixtures';
import type { StudyAnswer, StudyCard } from '~/utils/study';
import { answersOf, forgetOfflineStudy, keepOfflineFor, offlineReader, SAVED } from './studyDevice';
import {
  dealPlan,
  keepLook,
  keepMedia,
  keptBytes,
  keptFor,
  loadPlan,
  type OfflinePlan,
  savePlan,
  withKeptMedia,
} from './studyOffline';
import { StudyOutbox } from './studyQueue';

const TODAY = studyDayOf(NOON, RULES.timeZone, RULES.dayStartHour);
const MINUTE = 60_000;
const key = (n: number) => `${n}:たべる:reading`;
const startOf = (day: number) => studyDayStart(TODAY + day, RULES.timeZone, RULES.dayStartHour);

/** A review due `day` days from today, or a new word for that day. */
const review = (n: number, day = 0) => ({
  ...studyCard(key(n), { schedule: reviewSchedule({ dueAt: startOf(day), lastReviewAt: startOf(day - 10) }) }),
  day: TODAY + day,
});
const fresh = (n: number, day = 0) => ({ ...studyCard(key(n), { schedule: schedule() }), day: TODAY + day });

test('two skills of the same character stay separate offline', async () => {
  const cards = (['writing', 'recognition'] as const).map((skill, i) => ({
    ...review(i + 1),
    key: `kanji:雨:${skill}`,
    kanji: {
      skill,
      character: '雨',
      level: '10級',
      meanings: ['rain'],
      readings: ['あめ'],
      strokes: ['M1 2'],
      numbers: [],
      strokeCount: 8,
    },
  }));
  const kept = plan(cards);
  const available = dealPlan(kept, [], NOON, ['kanji:雨:writing']);
  expect(available.cards.map((card) => [card.key, card.kanji?.strokes])).toEqual([['kanji:雨:recognition', ['M1 2']]]);
});
test('offline writing retains the references and waits when recognition is in hand', () => {
  const glyph = {
    character: '食',
    skill: 'writing' as const,
    level: null,
    meanings: ['eat'],
    readings: ['た'],
    numbers: [],
    strokes: ['M1 2'],
    strokeCount: 9,
  };
  const writing = {
    ...review(1),
    key: '1:たべる:writing',
    kanji: { ...glyph, character: '食べる', readings: ['たべる'], parts: [glyph] },
  };
  const kept = plan([review(1), writing]);
  expect(dealPlan(kept, [], NOON).cards.map((c) => c.key)).toEqual([key(1)]);
  expect(dealPlan(kept, [], NOON, [key(1)]).cards).toEqual([]);
  expect(dealPlan(kept, [said(1, 3)], NOON + MINUTE).cards[0]?.kanji?.parts).toEqual([glyph]);
});
const DECK = 1;
const plan = (
  cards: OfflinePlan['cards'],
  room: Array<{ reviews?: number; fresh?: number }> = [{}, {}, {}],
): OfflinePlan => ({
  reader: 7,
  locale: 'en',
  clock: 0,
  cards,
  days: room.map(({ reviews, fresh = 0 }, n) => ({
    day: TODAY + n,
    rooms: (reviews === undefined ? {} : { [DECK]: reviews }) as Record<number, number>,
    fresh: { [DECK]: fresh },
  })),
  decks: [],
  load: [],
  settings: settings(),
  rules: RULES,
  today: TODAY,
  now: NOON,
});
const said = (n: number, rating: StudyAnswer['rating'], reviewedAt = NOON): StudyAnswer => ({
  clientId: `${n}-${reviewedAt}`,
  key: key(n),
  rating,
  reviewedAt,
  durationMs: 1000,
  segment: null,
});
/** The numbers of the cards it gives. */
const deal = (...args: Parameters<typeof dealPlan>) =>
  dealPlan(...args).cards.map((card) => Number(card.key.split(':')[0]));

describe('dealing the cards kept here', () => {
  test('gives what is due today, with the new words of today among them', () => {
    const kept = plan(
      [review(1), review(2), review(3), review(4, 1), fresh(5), fresh(6, 1)],
      [{ fresh: 1 }, { fresh: 1 }],
    );

    expect(deal(kept, [], NOON)).toEqual([1, 2, 5, 3]);
    expect(dealPlan(kept, [], NOON, [], 2)).toMatchObject({
      more: 2,
      moreByKind: { fresh: 1, learning: 0, reviews: 1 },
      counts: { due: 3, newLeft: 1 },
    });
    // Tomorrow what is left joins what comes then, though not the new words: there is room for as many as any day.
    expect(deal(kept, [], NOON + DAY)).toEqual([1, 2, 5, 3, 4]);
  });

  test('moves each card on with the answers given since', () => {
    const kept = plan([review(1), review(2), fresh(3), fresh(4), fresh(5, 1)], [{ fresh: 2 }, { fresh: 2 }]);
    const answers = [said(1, 3), said(2, 1), said(3, 3, NOON + MINUTE)];

    // The failed one comes back in ten minutes, the new one in two days.
    expect(deal(kept, answers, NOON + 2 * MINUTE)).toEqual([2, 4]);
    expect(dealPlan(kept, answers, NOON + 2 * MINUTE).cards[0]?.schedule).toEqual(
      applyReview(review(2).schedule, 1, NOON, { rules: RULES, seed: key(2) }),
    );
    expect(deal(kept, [...answers, said(2, 3, NOON + 11 * MINUTE)], NOON + DAY)).toEqual([2, 4, 5]);
    expect(deal(kept, answers, NOON + 2 * DAY)).toContain(3);
  });

  test('a card by ear waits for a day on which its word is not read', () => {
    const ear = (n: number, day = 0) => ({ ...review(n, day), key: `${n}:たべる:listening`, byEar: true });
    const dealt = (...args: Parameters<typeof dealPlan>) => dealPlan(...args).cards.map((card) => card.key);
    // The server gives the second one for tomorrow: its word was read before these cards came.
    const kept = plan([review(1), ear(1), { ...ear(2), day: TODAY + 1 }, ear(3)]);

    expect(dealt(kept, [], NOON)).toEqual([key(1), ear(3).key]);
    expect(dealt(kept, [said(1, 3)], NOON + MINUTE)).toEqual([ear(3).key]);
    expect(dealt(kept, [said(1, 3)], NOON + DAY)).toEqual([ear(1).key, ear(2).key, ear(3).key]);
    // Nor does it come while its word is still to be read.
    expect(dealt(kept, [], NOON + DAY)).toEqual([key(1), ear(2).key, ear(3).key]);
  });

  test('an answer the kept card has behind it does not count twice', () => {
    const card = review(1);
    const answered = { ...card, schedule: applyReview(card.schedule, 1, NOON, { rules: RULES, seed: card.key }) };

    const dealt = dealPlan(plan([answered]), [said(1, 1)], NOON + 11 * MINUTE).cards[0];

    expect(dealt?.schedule).toEqual(answered.schedule);
  });

  test('puts the new words where the reader has them', () => {
    const kept = (newPlace: 'mixed' | 'first' | 'last') => ({
      ...plan([review(1), review(2), review(3), fresh(5)], [{ fresh: 1 }]),
      settings: settings({ options: { newPlace } as never }),
    });
    expect(deal(kept('first'), [], NOON)).toEqual([5, 1, 2, 3]);
    expect(deal(kept('last'), [], NOON)).toEqual([1, 2, 3, 5]);
  });

  test('a word failed as often as the reader wants in a day waits for the next one, like on the server', () => {
    const rules = { ...RULES, failsToday: 2 };
    const kept = { ...plan([{ ...review(1), failed: 1 }, review(2)]), rules };
    // The first had failed once before these cards came.
    const answers = [said(1, 1), said(2, 1)];
    expect(deal(kept, answers, NOON + 11 * MINUTE)).toEqual([2]);
    expect(deal(kept, [...answers, said(2, 1, NOON + 11 * MINUTE)], NOON + 22 * MINUTE)).toEqual([]);
    expect(deal(kept, answers, NOON + DAY)).toEqual([2, 1]);
    // The count starts again each day.
    expect(deal(kept, [...answers, said(1, 1, NOON + DAY)], NOON + DAY + 11 * MINUTE)).toContain(1);
  });

  test('a word that an answer paused is gone, and its card by ear with it', () => {
    const slips = { ...review(1), schedule: { ...review(1).schedule, lapses: 5 } };
    const ear = { ...review(1), key: '1:たべる:listening', byEar: true };
    const kept = (slipPause: boolean) => ({
      ...plan([slips, ear, review(2)]),
      settings: settings({ options: { slipPause } as never }),
    });
    const answers = [said(1, 1)];
    expect(deal(kept(true), answers, NOON + DAY)).toEqual([2]);
    expect(deal(kept(false), answers, NOON + DAY)).toEqual([1, 2]);
  });

  test('a failed word comes as early as the reader has it, with the rest behind it', () => {
    const kept = (learnAhead: number) => ({
      ...plan([review(1)]),
      settings: settings({ options: { learnAhead } as never }),
    });
    expect(deal(kept(20), [said(1, 1)], NOON + MINUTE)).toEqual([1]);
    expect(deal(kept(5), [said(1, 1)], NOON + MINUTE)).toEqual([]);
    expect(deal(kept(5), [said(1, 1)], NOON + 6 * MINUTE)).toEqual([1]);
    // Of several, the one whose minutes were up before.
    const failed = [said(2, 1), said(1, 1, NOON + MINUTE)];
    expect(deal(plan([review(1), review(2), review(3)]), failed, NOON + 20 * MINUTE)).toEqual([2, 1, 3]);
  });

  test('gives no more reviews and new words than the day has room for', () => {
    const cards = [review(1), review(2), review(3), review(4), fresh(5), fresh(6), fresh(7)];
    const kept = plan(cards, [{ reviews: 3, fresh: 2 }, { reviews: 3 }]);

    expect(deal(kept, [], NOON)).toHaveLength(5);
    expect(deal(kept, [said(1, 3), said(5, 3)], NOON + MINUTE)).toEqual([2, 6, 3]);
    // The ones on the page take their place too.
    expect(deal(kept, [said(1, 3)], NOON + MINUTE, [key(2), key(5)])).toEqual([3, 6]);
    // After the last day it knows of there are no new words, and what is due still comes.
    expect(deal(kept, [], NOON + 5 * DAY)).toEqual([1, 2, 3, 4]);
  });

  test('gives no new words while more cards wait than the reader wants, with the ones that other days left', () => {
    const kept = {
      ...plan([review(1), review(2), review(3, 1), fresh(4), fresh(5, 1)], [{ fresh: 1 }, { fresh: 1 }]),
      settings: settings({ options: { pauseNewAbove: 2 } as never }),
    };
    expect(deal(kept, [], NOON).sort()).toEqual([1, 2, 4]);
    // The reviews of today were left for tomorrow.
    expect(deal(kept, [], NOON + DAY)).toEqual([1, 2, 3]);
    expect(deal(kept, [said(1, 3, NOON + DAY)], NOON + DAY + MINUTE).sort()).toEqual([2, 3, 4]);
    // One on the page has not been answered yet.
    expect(deal(kept, [], NOON + DAY, [key(1)])).toEqual([2, 3]);
  });

  test('gives no new words while there are more reviews than fit in the day, for a reader who wants that', () => {
    const kept = {
      ...plan(
        [review(1), review(2), review(3, 1), fresh(4), fresh(5, 1)],
        [
          { reviews: 2, fresh: 1 },
          { reviews: 2, fresh: 1 },
        ],
      ),
      settings: settings({ options: { maxReviews: 2, pauseNewAbove: 'day' } as never }),
    };
    expect(deal(kept, [], NOON).sort()).toEqual([1, 2, 4]);
    // The ones on the page take their place, and are not left over.
    expect(deal(kept, [], NOON, [key(1)]).sort()).toEqual([2, 4]);
    // The reviews of today were left for tomorrow, and one of them does not fit even with the others done.
    expect(deal(kept, [], NOON + DAY)).toEqual([1, 2]);
    expect(deal(kept, [said(1, 3, NOON + DAY), said(2, 3, NOON + DAY)], NOON + DAY + MINUTE)).toEqual([]);
  });

  test('keeps the place of a failed word each time it comes back, for a reader who wants that', () => {
    const kept = (countFails: boolean) => ({
      ...plan([review(1), review(2), review(3), review(4)], [{ reviews: 3 }, { reviews: 3 }]),
      settings: settings({ options: { maxReviews: 3, countFails } as never }),
    });
    const once = [said(1, 1)];
    const twice = [...once, said(1, 1, NOON + 11 * MINUTE)];

    expect(deal(kept(true), [], NOON)).toEqual([1, 2, 3]);
    expect(deal(kept(true), once, NOON + MINUTE)).toEqual([1, 2]);
    expect(deal(kept(true), twice, NOON + 12 * MINUTE)).toEqual([1]);
    expect(deal(kept(false), twice, NOON + 12 * MINUTE)).toEqual([1, 2, 3]);
    // Tomorrow has as much room as any day, with a place for the one that is still to be known.
    expect(deal(kept(true), twice, NOON + DAY)).toEqual([1, 2, 3]);
    const rooms = (countFails: boolean, answers: StudyAnswer[]) =>
      dealPlan(kept(countFails), answers, NOON + 12 * MINUTE, [], 1).rooms;
    expect(rooms(true, once)).toEqual({ [DECK]: { free: 2, more: 1 } });
    expect(rooms(true, twice)).toEqual({ [DECK]: { free: 1, more: 0 } });
    expect(rooms(false, once)).toEqual({});
  });

  describe('of several decks', () => {
    const ofOther = (card: OfflinePlan['cards'][number]) => ({ ...card, deck: 2 });
    const cards = [review(1), review(2), ofOther(review(3)), ofOther(review(4)), fresh(5), ofOther(fresh(6))];
    const kept = (days: OfflinePlan['days'], decks: OfflinePlan['decks'] = []) => ({ ...plan(cards), days, decks });

    test('each has its own room, and its own new words', () => {
      const day = { day: TODAY, rooms: { 2: 1 }, fresh: { [DECK]: 1, 2: 1 } };
      expect(deal(kept([day]), [], NOON).sort()).toEqual([1, 2, 3, 5, 6]);
      // The answers in one take no room of the other.
      expect(deal(kept([day]), [said(1, 3), said(5, 3)], NOON + MINUTE).sort()).toEqual([2, 3, 6]);
      expect(deal(kept([day]), [said(3, 3)], NOON + MINUTE).sort()).toEqual([1, 2, 5, 6]);
    });

    test('share one room while the reader catches up', () => {
      const day = { day: TODAY, rooms: { 0: 3 }, fresh: {} };
      expect(deal(kept([day]), [], NOON)).toEqual([1, 2, 3]);
      expect(deal(kept([day]), [said(4, 3)], NOON + MINUTE)).toEqual([1, 2]);
    });

    test('each gives the dates that it decides', () => {
      const decks = [{ id: 2, settings: { retention: 0.7, slipPause: true } }];
      const days = [{ day: TODAY, rooms: {}, fresh: {} }];
      const schedules = (n: number) => {
        const after = dealPlan(kept(days, decks), [said(n, 3)], NOON + 400 * DAY).cards;
        return after.find((card) => card.key === key(n))?.schedule.intervalDays ?? 0;
      };
      expect(schedules(3)).toBeGreaterThan(schedules(1));
    });
  });
});

describe('what this device keeps', () => {
  let stores: ReturnType<typeof stubCaches>;
  const fetched: string[] = [];

  beforeEach(() => {
    localStorage.clear();
    keepOfflineFor({ userId: '7', preferences: {} });
    fetched.length = 0;
    stores = stubCaches();
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url);
      if (url.includes('gone')) return new Response('', { status: 404 });
      return new Response(`bytes of ${url}`, { headers: { 'content-length': '40' } });
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => `blob:${(blob as Blob).size}`);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const withMedia = (n: number, name: string): StudyCard & { day: number } => {
    const card = review(n);
    const { scene, word } = card;
    if (!scene) throw new Error('A card of the tests has a scene');
    const urls = { ...scene.segment.urls, imageUrl: `https://cdn/${name}.webp`, audioUrl: `https://cdn/${name}.mp3` };
    const pitch = [{ downstep: 2, audioUrl: 'https://cdn/word.opus' }];
    return { ...card, word: { ...word, pitch }, scene: { ...scene, segment: { ...scene.segment, urls } } };
  };

  test('is nothing until cards are saved, and then the cards of that reader', async () => {
    expect(await loadPlan()).toBeNull();
    const kept = plan([withMedia(1, 'one')]);
    await savePlan(kept);
    expect([offlineReader(), await loadPlan()]).toEqual([7, kept]);
  });

  test('has the colours of the page, for the one that opens without a connection', async () => {
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.setAttribute('title', 'a "quote"');
    await keepLook(7);
    await keepMedia(plan([withMedia(1, 'one')]), () => {});
    const look = await (await stores.get('nd-study:7')?.match('/nd-study-look'))?.text();
    expect(look).toMatch(/^<html [^>]*data-theme="light"[^>]*>$/);
    expect(look).toContain('title="a &quot;quote&quot;"');
  });

  test('is of use to that reader until the last card has its answer', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOON);
    expect(await keptFor(7)).toBeNull();
    await savePlan(plan([review(1), review(2, 1)]));
    expect([await keptFor(7), await keptFor(8)]).toEqual(['cards', null]);
    new StudyOutbox(7).add(said(1, 3));
    expect(await keptFor(7)).toBe('none');
  });

  test('is every picture and sound of the cards, brought once, and none of the cards that left', async () => {
    const whole = vi.fn();
    const first = plan([withMedia(1, 'one'), withMedia(2, 'gone')]);
    await savePlan(first);
    await keepMedia(first, whole);
    expect(whole).toHaveBeenLastCalledWith(2);
    // Both cards say the same word.
    expect(fetched).toHaveLength(5);

    const second = plan([withMedia(1, 'one'), withMedia(3, 'three')]);
    await savePlan(second);
    await keepMedia(second, whole);
    expect(fetched.slice(5).sort()).toEqual(['https://cdn/three.mp3', 'https://cdn/three.webp']);
    await savePlan(plan([withMedia(3, 'three')]));
    await keepMedia(plan([withMedia(3, 'three')]), whole);
    expect([...(stores.get('nd-study:7')?.entries.keys() ?? [])].sort()).toEqual([
      'http://localhost/nd-study-days',
      'https://cdn/three.mp3',
      'https://cdn/three.webp',
      'https://cdn/word.opus',
    ]);
    expect(await keptBytes(7)).toBe(120);
  });

  test('is what the reader brought to a card, whose address is another every day', async () => {
    const onDay = (pass: string) => {
      const text = JSON.stringify({ ...cardOfTheirs(), day: TODAY });
      return plan([JSON.parse(text.replaceAll('own.v1.pass', pass))]);
    };
    const first = onDay('own.v1.monday');
    first.cards[0]?.word.pitch?.splice(0);
    await savePlan(first);
    await keepMedia(first, () => {});
    expect(fetched.map((url) => url.split('/').at(-1)).sort()).toEqual(['picture-1.jpg', 'sound-1.mp3', 'word-1.ogg']);

    const second = onDay('own.v1.tuesday');
    second.cards[0]?.word.pitch?.splice(0);
    await savePlan(second);
    await keepMedia(second, () => {});
    expect(fetched).toHaveLength(3);
    const shown = await withKeptMedia(7, second.cards[0] as StudyCard, []);
    expect([shown.own?.picture, shown.own?.sound, shown.wordSound].every((url) => url?.startsWith('blob:'))).toBe(true);
  });

  test('says so when there is no room left', async () => {
    const kept = plan([withMedia(1, 'one')]);
    await savePlan(kept);
    (stores.get('nd-study:7') as { full: boolean }).full = true;
    await expect(keepMedia(kept, () => {})).rejects.toThrow('No room');
  });

  test('is what the card shows, and what is missing keeps its address', async () => {
    const kept = plan([withMedia(1, 'one'), withMedia(2, 'gone')]);
    await savePlan(kept);
    await keepMedia(kept, () => {});
    const made: string[] = [];
    const [one, gone] = await Promise.all(kept.cards.map((card) => withKeptMedia(7, card, made)));
    expect(one?.scene?.segment.urls).toMatchObject({ imageUrl: 'blob:29', audioUrl: 'blob:28' });
    expect(one?.word.pitch?.[0]?.audioUrl).toBe('blob:30');
    expect(gone?.scene?.segment.urls).toMatchObject({ imageUrl: 'https://cdn/gone.webp' });
    expect(made.sort()).toEqual(['blob:28', 'blob:29', 'blob:30', 'blob:30']);
  });

  test('all goes at once, with the page that opens without a connection and nothing else of the site', async () => {
    const unregister = { study: vi.fn(), other: vi.fn() };
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistrations: async () => [
          { scope: 'http://localhost/es/study', unregister: unregister.study },
          { scope: 'http://localhost/', unregister: unregister.other },
        ],
      },
    });
    await savePlan(plan([]));
    await caches.open('nd-study-page:abc');
    await caches.open('somebody-else');
    localStorage.setItem(`${answersOf(7)}${SAVED}a`, '{}');
    localStorage.setItem(`${answersOf(7)}b`, '{}');

    await forgetOfflineStudy();

    expect([offlineReader(), await loadPlan(), ...stores.keys()]).toEqual([null, null, 'somebody-else']);
    // An answer that waits to be sent is still theirs.
    expect(Object.keys(localStorage)).toEqual([`${answersOf(7)}b`]);
    expect(unregister.study).toHaveBeenCalled();
    expect(unregister.other).not.toHaveBeenCalled();
  });
});
