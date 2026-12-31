import { describe, expect, test } from 'vitest';
import { deckView, deckWith } from '../../test/anki-deck-server';
import { NOON, settings, studyDeck, studySource, summary } from '../../test/study-fixtures';
import {
  allToday,
  canStudy,
  canStudyToday,
  decksOf,
  isAsInAnki,
  leftInAnki,
  listMark,
  shareDone,
  partTexts,
  sourceKind,
  toGo,
  wordsPath,
} from './studyDecks';

const { counts } = summary();
const today = { fresh: 8, learning: 3, due: 20, minutes: 6 };

describe('a deck', () => {
  test('has its words of today with the cards of its deck of Anki', () => {
    const view = deckView({ counts: { fresh: 4, learning: 2, due: 9, later: 1, done: 0 }, minutes: 5 });
    const decks = [studyDeck({ id: deckWith(5), anki: 5, today }), studyDeck({ id: 3, today })];
    const [both, own] = decksOf({ decks }, [view]);
    // The ones being learned are apart from the reviews, and those whose minutes are not up yet are with them.
    expect(both?.today).toEqual({ fresh: 12, learning: 6, due: 27, minutes: 11 });
    expect([own?.today, own?.view]).toEqual([today, null]);
    // One that is not ready gives nothing.
    expect(decksOf({ decks }, [{ ...view, status: 'paused' }])[0]?.today).toEqual(today);
  });

  test('can be studied while something of it is due, or comes back within the minutes that a word can come early', () => {
    const deck = { id: 3, view: null };
    const with_ = (some: Partial<typeof today>, more = {}) =>
      summary({
        decks: [studyDeck({ id: 3, today: { fresh: 0, learning: 0, due: 0, minutes: 0, ...some } })],
        ...more,
      });
    expect(canStudy(deck, with_({ due: 1 }), NOON)).toBe(true);
    expect(canStudy(deck, with_({}), NOON)).toBe(false);
    const learning = (nextDueAt: number) => with_({ learning: 1 }, { nextDueAt });
    expect(canStudy(deck, learning(NOON + 10 * 60_000), NOON)).toBe(true);
    expect(canStudy(deck, learning(NOON + 60 * 60_000), NOON)).toBe(false);
    expect(canStudy(deck, learning(NOON + 10 * 60_000), NOON, 0)).toBe(false);
    const view = deckView({ counts: { fresh: 1, learning: 0, due: 0, later: 0, done: 0 } });
    expect(canStudy({ id: 3, view }, with_({}), NOON)).toBe(true);
    expect(canStudy({ id: 3, view: { ...view, status: 'asked' } }, with_({}), NOON)).toBe(false);
  });
});

test('all of them make one day', () => {
  const day = summary({ counts: { ...counts, due: 30, learning: 4, later: 2, newLeft: 13 }, minutes: 9 });
  expect(allToday(day, [])).toEqual({ fresh: 13, learning: 6, due: 26, minutes: 9 });
  const anki = [deckView({ counts: { fresh: 4, learning: 0, due: 9, later: 0, done: 0 }, minutes: 5 })];
  expect(allToday(day, anki)).toEqual({ fresh: 17, learning: 6, due: 35, minutes: 14 });
  expect(leftInAnki(anki)).toBe(13);
  expect(canStudyToday(summary(), settings(), anki, NOON)).toBe(true);
  expect(canStudyToday(summary(), settings(), [], NOON)).toBe(false);
});

test('of a source, what is known and what is to go', () => {
  const words = { all: 3_276, total: 3_276, known: 300, mature: 1_000, young: 96, left: 1_700, out: 72 };
  expect(toGo(words)).toBe(1_808);
  expect(shareDone(words)).toBeCloseTo(0.4188, 3);
  expect(shareDone({ ...words, total: 0 })).toBe(0);
  expect(wordsPath(studySource({ id: 4 }))).toBe('/study/cards?source=4');
  // One with words that are known and no card yet has only the ones to come to show.
  const none = { all: 700, total: 700, known: 40, mature: 0, young: 0, left: 660, out: 0 };
  expect(wordsPath(studySource({ id: 4, words: none }))).toBe('/study/cards?filter=next&source=4');
});

test('looks as in Anki while it has cards that came so, unless the reader wants ours', () => {
  const looks = (deck: Parameters<typeof studyDeck>[0]) => isAsInAnki(studyDeck(deck));
  expect(looks({ looks: true })).toBe(true);
  expect(looks({ looks: true, settings: { asInAnki: false } })).toBe(false);
  expect(looks({ looks: false })).toBe(false);
});

test.each([
  ['jlpt-n5', 'N5'],
  ['common-2000', '2k'],
  ['starter-1500', '1.5k'],
  ['kaishi-1500', '1.5k'],
  ['counters', ''],
])('the mark of %s is "%s"', (list, mark) => expect(listMark(list)).toBe(mark));

test('says what kind of thing a source is', () => {
  const media = { publicId: 'x', category: 'ANIME', film: false } as never;
  expect(sourceKind({ list: 'jlpt-n5' })).toBe('study.source.kind.list');
  expect(sourceKind({ kanji: { name: 'N5', characters: '日', skill: 'writing' } })).toBe('study.new.ways.kanji');
  expect(sourceKind({ kanji: { name: 'Hiragana', unit: 'kana', characters: 'あ', skill: 'recognition' } })).toBe(
    'study.new.ways.kana',
  );
  expect(sourceKind({ text: { id: 1, name: 'A song' } })).toBe('study.source.kind.text');
  expect(sourceKind({ collection: { publicId: 'c', name: 'Mine' } })).toBe('study.source.kind.collection');
  expect(sourceKind({ media })).toBe('study.source.kind.anime');
  expect(sourceKind({ media: { ...(media as object), category: 'JDRAMA' } as never })).toBe('study.source.kind.drama');
  expect(sourceKind({ media: { ...(media as object), film: true } as never })).toBe('study.source.kind.film');
  const of = (category: string) => ({ ...(media as object), category }) as never;
  expect(sourceKind({ media: of('AUDIOBOOK') })).toBe('study.source.kind.audiobook');
  expect(sourceKind({ media: of('YOUTUBE') })).toBe('study.source.kind.youtube');
  expect([media, of('AUDIOBOOK'), of('YOUTUBE')].map((one) => partTexts(one as never).all)).toEqual([
    'study.source.episodes',
    'study.source.chapters',
    'study.source.videos',
  ]);
});
