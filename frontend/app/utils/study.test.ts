import { createFetch } from 'ofetch';
import { describe, expect, test, vi } from 'vitest';
import {
  cardOfTheirs,
  NOON,
  ownScene,
  reviewSchedule,
  scene,
  settings,
  studyCard,
  summary,
  TABERU,
} from '../../test/study-fixtures';
import { studyI18n } from '../../test/study-i18n';
import {
  formatWait,
  moreWordsToday,
  sceneResult,
  soundsOf,
  studyApi,
  whenTheyComeBack,
  type StudyCounts,
} from './study';
import { earlyFor } from './studyDecks';
import { waitingNow } from '@brigadasos/nadeshiko-shared/study';

const MINUTE = 60_000;
const review = (intervalDays: number) => ({ state: 'review' as const, intervalDays, dueAt: 0 });
const learning = (minutes: number) => ({ state: 'learning' as const, intervalDays: 0, dueAt: NOON + minutes * MINUTE });
/** Languages put different kinds of space between a number and its unit. */
const plain = (text: string) => text.replace(/\s/g, ' ');

test.each([
  [learning(10), 'en', '10 min'],
  [learning(0.2), 'en', '1 min'],
  [learning(5.4999), 'en', '6 min'],
  [learning(90), 'es', '2 h'],
  [review(1), 'en', '1 day'],
  [review(29), 'es', '29 días'],
  [review(45), 'en', '1.5 months'],
  [review(400), 'es', '1,1 años'],
])('a wait of %o reads in %s as %s', (card, locale, text) => {
  expect(plain(formatWait(card, NOON, locale))).toBe(text);
});

describe('sceneResult', () => {
  test('marks the word in the sentence, by the tokens that say it', () => {
    const { segment, media } = sceneResult({ ...scene(), wordTokens: [1, 3] });
    expect(segment.textJa.matchSpans).toEqual([
      { b: 2, e: 4, kind: 'word' },
      { b: 5, e: 8, kind: 'word' },
    ]);
    expect(media.publicId).toBe('show-1');
  });

  test('a token that is no longer there marks nothing', () => {
    expect(sceneResult({ ...scene(), wordTokens: [9] }).segment.textJa.matchSpans).toEqual([]);
  });
});

describe('what sounds by itself', () => {
  const [word, said] = ['https://cdn.test/pitch/taberu-2.opus', 'https://cdn.test/scene-1.mp3'];
  const known = studyCard(undefined, { schedule: reviewSchedule() });
  const usual = settings().options;

  test.each([
    ['none', [], []],
    ['new', [word], []],
    ['word', [word], [word]],
    ['scene', [said], [said]],
  ] as const)('with the front: %s', (frontSound, ofNew, ofKnown) => {
    const options = { ...usual, frontSound };
    expect(soundsOf(studyCard(), 'front', options)).toEqual(ofNew);
    expect(soundsOf(known, 'front', options)).toEqual(ofKnown);
    // One by ear is its scene, whatever the others have.
    expect(soundsOf({ ...known, byEar: true }, 'front', options)).toEqual([said]);
  });

  test.each([
    ['none', []],
    ['scene', [said]],
    ['word', [word]],
    ['both', [word, said]],
  ] as const)('with the answer: %s', (backSound, sounds) => {
    expect(soundsOf(known, 'back', { ...usual, backSound })).toEqual(sounds);
  });

  test('is what the reader brought before ours, and nothing twice', () => {
    const both = { ...usual, backSound: 'both' as const };
    expect(soundsOf(cardOfTheirs(), 'back', both)).toEqual(['/d/own.v1.pass/word-1.ogg', '/d/own.v1.pass/sound-1.mp3']);
    // Without a sentence that sounds, the word says it all.
    const quiet = cardOfTheirs({ own: ownScene({ sound: null }) });
    expect(soundsOf(quiet, 'back', both)).toEqual(['/d/own.v1.pass/word-1.ogg']);
    const mute = studyCard(undefined, { scene: null, word: { ...TABERU, pitch: [] } });
    expect(soundsOf(mute, 'back', both)).toEqual([]);
  });
});

test('a word in its minutes comes as early as the reader has it', () => {
  expect([earlyFor(null), earlyFor(settings())]).toEqual([20 * MINUTE, 20 * MINUTE]);
  const none = settings({ options: { learnAhead: 0 } as never });
  expect(earlyFor(none)).toBe(0);
  const waits = summary({ counts: { ...summary().counts, later: 3 }, nextDueAt: NOON + 10 * MINUTE });
  expect([waitingNow(waits, NOON), waitingNow(waits, NOON, earlyFor(none))]).toEqual([3, 0]);
});

const counts = (some: Partial<StudyCounts>): StudyCounts => ({ ...summary().counts, ...some });

describe('what a session would show now', () => {
  test.each([
    ['reviews and new words, and the ones that come back during it', { due: 4, newLeft: 6, later: 2 }, null, 12],
    ['words whose minutes are nearly up', { later: 3 }, NOON + 20 * MINUTE, 3],
    ['not words that wait an hour, which it would not give yet', { later: 3 }, NOON + 60 * MINUTE, 0],
    ['nothing', {}, NOON + 3 * 60 * MINUTE, 0],
  ])('%s', (_name, some, nextDueAt, cards) => {
    expect(waitingNow(summary({ counts: counts(some), nextDueAt }), NOON)).toBe(cards);
  });
});

test.each([
  ['the first time', 0, null, 10],
  ['again', 10, { day: 20_522, count: 10 }, 20],
  ['with some of the last ones still to do', 4, { day: 20_522, count: 10 }, 20],
  ['after more than the daily amount without asking', 15, null, 25],
  ['when the last time was another day', 0, { day: 20_521, count: 30 }, 10],
])('ten more words today, %s', (_name, beyond, extraNew, count) => {
  const { options } = settings();
  expect(moreWordsToday(settings({ options: { ...options, extraNew } }), summary({ day: 20_522, beyond }), 10)).toEqual(
    {
      options: { extraNew: { day: 20_522, count } },
    },
  );
});

describe('when the cards in their learning minutes come back', () => {
  const text = (words: Parameters<typeof summary>[0], anki: { later: number; nextDueAt: number } | null = null) => {
    const theirs = anki ? [{ counts: { later: anki.later }, nextDueAt: anki.nextDueAt }] : [];
    return whenTheyComeBack(studyI18n.t, { words: summary(words), anki: theirs }, NOON, 'en');
  };

  test('the words that are studied here', () => {
    expect(text({ counts: counts({ later: 1 }), nextDueAt: NOON + 8 * MINUTE })).toBe('1 word comes back in 8 minutes');
    expect(text({ counts: counts({ later: 3 }), nextDueAt: NOON + 65 * MINUTE })).toBe('3 words come back in 1 hour');
    expect(text({ tomorrow: { due: 9, fresh: 0 } })).toBe('');
  });

  test('with those of their Anki, all of them are cards, from the first one', () => {
    const words = { counts: counts({ later: 1 }), nextDueAt: NOON + 40 * MINUTE };
    const anki = { later: 2, nextDueAt: NOON + 8 * MINUTE };
    expect(text(words, anki)).toBe('3 cards come back in 8 minutes');
    expect(text({}, anki)).toBe('2 cards come back in 8 minutes');
    // Those are words.
    expect(text(words, { ...anki, later: 0 })).toBe('1 word comes back in 40 minutes');
  });
});

test('the end of a session is asked for again when the server is busy', async () => {
  const replies = [new Response('{}', { status: 503 }), Response.json({ summary: summary() })];
  const fetch = vi.fn(async () => replies.shift() as Response);
  vi.stubGlobal('$fetch', createFetch({ fetch }));
  expect(await studyApi.finish(7)).toEqual({ summary: summary() });
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});
