import { describe, expect, test } from 'vitest';
import {
  type AnkiAnswer,
  type AnkiPlace,
  answersOf,
  canRead,
  studiedOf,
  withoutEntities,
  wordIn,
  wordOf,
} from './ankiCards';

test('what HTML writes with a name or a number is read as what it is', () => {
  expect(withoutEntities('a&nbsp;&amp;&nbsp;b &lt;i&gt; &quot;&#29483;&#x732b;&QUOT;')).toBe('a & b <i> "猫猫"');
  // Once, and only what is one.
  expect(withoutEntities('&amp;lt; &eacute; &#1114112;&#x110000;100%&')).toBe('&lt; &eacute; 100%&');
});

describe('the word in a field', () => {
  test.each([
    ['食べる', '食べる', undefined],
    ['<div><b>食べる</b></div>', '食べる', undefined],
    [' 食[た]べる', '食べる', 'たべる'],
    ['<ruby>食<rp>(</rp><rt>た</rt><rp>)</rp></ruby>べる', '食べる', 'たべる'],
    ['食べる（たべる）', '食べる', 'たべる'],
    ['食べる【たべる】 to eat', '食べる', undefined],
    ['見る、観る', '見る', undefined],
    ['the word<br>食べる&nbsp;', '食べる', undefined],
    ['[sound:taberu.mp3]食べる', '食べる', undefined],
    ['〜さん', 'さん', undefined],
    ['ＣＤ', 'ＣＤ', undefined],
  ])('%s is %s', (field, word, reading) => {
    const found = wordIn(field);
    expect(found.reading).toBe(reading);
    expect(found.word.replace(/toeat$/, '')).toBe(word);
  });

  test.each([
    ['bold in a sentence', '昨日は<b>猫</b>を見た。'],
    ['highlighted in a sentence', '昨日は<span class="highlight">猫</span>を見た。'],
    ['in a gap', '昨日は{{c1::猫::animal}}を見た。'],
    ['underlined', '昨日は<u class="x">猫</u>を見た。'],
  ])('is the one %s', (_name, field) => {
    expect(wordIn(field).word).toBe('猫');
  });

  test('takes no time to find in a very long text', () => {
    const before = performance.now();
    wordIn('字'.repeat(200_000));
    wordIn(`${'字[じ'.repeat(50_000)}`);
    expect(performance.now() - before).toBeLessThan(500);
  });
});

describe('how a word is read', () => {
  test.each([
    ['食べる', 'たべる', true],
    ['食べる', 'タベル', true],
    ['食べる', 'たべ', false],
    ['食べる', 'べる', false],
    ['取り引き', 'とりひき', true],
    ['引き取り', 'とりひき', false],
    ['一ヶ月', 'いっかげつ', true],
    ['ねこ', 'ねこ', true],
    ['ねこ', 'いぬ', false],
    ['猫', '猫', false],
    ['猫', undefined, false],
  ])('%s as %s: %s', (word, reading, can) => {
    expect(canRead(word, reading)).toBe(can);
  });

  test('takes no time to say no', () => {
    const before = performance.now();
    expect(canRead('字あ'.repeat(100), `${'あ'.repeat(39)}い`)).toBe(false);
    expect(canRead('字あ'.repeat(15), `${'あ'.repeat(39)}い`)).toBe(false);
    expect(performance.now() - before).toBeLessThan(100);
  });

  test('comes from the field of the word, or from the other one', () => {
    expect(wordOf(' 食[た]べる', 'to eat')).toEqual({ word: '食べる', reading: 'たべる' });
    expect(wordOf('食べる', '<b>たべる</b>')).toEqual({ word: '食べる', reading: 'たべる' });
    expect(wordOf('食べる', '食[た]べる')).toEqual({ word: '食べる', reading: 'たべる' });
    expect(wordOf('食べる', 'のむ')).toEqual({ word: '食べる', reading: undefined });
    expect(wordOf('食べる')).toEqual({ word: '食べる', reading: undefined });
  });
});

describe('the history of a card', () => {
  const at = (day: number) => Date.UTC(2026, 0, day);
  const row = (day: number, ease: number, more: Partial<AnkiAnswer> = {}): AnkiAnswer => ({
    at: at(day),
    ease,
    interval: 0,
    lastInterval: 0,
    factor: 2500,
    ms: 1000,
    kind: 1,
    ...more,
  });

  test('is its answers, with what they gave', () => {
    expect(
      answersOf([
        row(1, 3, { interval: -600, kind: 0 }),
        row(1.01, 3, { interval: 3, kind: 0 }),
        row(4, 1, { interval: 1, lastInterval: 3 }),
      ]),
    ).toEqual([
      [at(1), 3, 1000, -600],
      [Math.round(at(1.01)), 3, 1000, 3],
      [at(4), 1, 1000, 1],
    ]);
  });

  test('says that the card came learned when its older answers are gone', () => {
    const left = row(100, 3, { interval: 90, lastInterval: 40 });
    const learned = [at(60), 0, 0, 40];
    expect(answersOf([left, row(190, 3, { interval: 200, lastInterval: 90 })])).toEqual([
      learned,
      [at(100), 3, 1000, 90],
      [at(190), 3, 1000, 200],
    ]);
    const ahead = { ...left, kind: 3 };
    const practice = row(99, 3, { kind: 3, factor: 0, lastInterval: 40 });
    expect(answersOf([practice, ahead])[0]).toEqual(learned);
  });

  test('says nothing of it when the card was still being learned', () => {
    const tomorrow = row(2, 3, { interval: 3, lastInterval: 1, kind: 0 });
    const forgotten = row(2, 3, { interval: 1, lastInterval: 1, kind: 2 });
    const hoursLater = row(2, 3, { interval: 1, lastInterval: -7200 });
    for (const first of [tomorrow, forgotten, hoursLater]) expect(answersOf([first])).toHaveLength(1);
  });

  test('knows a step of a day from an interval by what comes after it', () => {
    const [first, step, left] = [
      row(1, 3, { interval: -600, kind: 0 }),
      row(1.01, 3, { interval: 1, lastInterval: -600, kind: 0 }),
      row(2, 3, { interval: 4, lastInterval: 1, kind: 0 }),
    ];
    const given = (log: AnkiAnswer[]) => answersOf(log).map(([, , , interval]) => interval);
    expect(given([first, step, left, row(6, 3, { interval: 9, lastInterval: 4 })])).toEqual([-600, -86_400, 4, 9]);
    // Until then nobody says it, and where the card is does.
    expect(given([first, step])).toEqual([-600, 1]);
    // The same for the steps after a failure, also when that failure had none and was only moved past midnight.
    const failed = row(6, 1, { interval: 3, lastInterval: 4 });
    expect(given([left, failed, row(9, 1, { interval: -600, lastInterval: 3, kind: 2 })])).toEqual([4, -259_200, -600]);
    expect(given([left, failed, row(9, 3, { interval: 5, lastInterval: 3 })])).toEqual([4, 3, 5]);
    // Nobody has a step of years.
    const years = row(6, 1, { interval: 9_000, lastInterval: 4 });
    expect(given([left, years, row(9, 3, { interval: 5, lastInterval: 9_000, kind: 2 })])).toEqual([4, 9_000, 5]);
  });

  test('begins again when it was learned from the start once more, as an old Anki leaves it', () => {
    const again = row(40, 1, { interval: -60, lastInterval: -60, kind: 0 });
    const log = [row(1, 3, { interval: 3, kind: 0 }), row(4, 3, { interval: 30, lastInterval: 3 }), again];
    expect(answersOf(log)).toEqual([
      [at(1), 3, 1000, 3],
      [at(4), 3, 1000, 30],
      [at(40) - 1, 0, 0, 0],
      [at(40), 1, 1000, -60],
    ]);
    // Once, however many steps it has then, and not twice when Anki said it.
    expect(answersOf([...log, row(40.01, 3, { interval: 1, kind: 0 })])).toHaveLength(5);
    const forgotten = row(39, 0, { kind: 4, factor: 0 });
    expect(answersOf([...log.slice(0, 2), forgotten, again]).map(([when]) => when)).toEqual([
      at(1),
      at(4),
      at(39),
      at(40),
    ]);
  });

  test('leaves out practice that Anki does not count', () => {
    const practice = row(5, 3, { kind: 3, factor: 0 });
    const early = row(6, 3, { kind: 3, factor: 2500, interval: 9 });
    expect(answersOf([row(1, 3), practice, early]).map(([when]) => when)).toEqual([at(1), at(6)]);
  });

  test('begins again when the card was forgotten', () => {
    const forgotten = row(5, 0, { kind: 4, factor: 0 });
    expect(answersOf([row(1, 3), forgotten, row(6, 3)]).map(([, rating]) => rating)).toEqual([3, 0, 3]);
  });

  test('a date set by hand is only an answer when the card began with it', () => {
    const byHand = row(5, 0, { kind: 4, interval: 30 });
    expect(answersOf([byHand, row(35, 3)])).toEqual([
      [at(5), 0, 0, 30],
      [at(35), 3, 1000, 0],
    ]);
    expect(answersOf([row(1, 3), byHand])).toHaveLength(1);
  });
});

describe('where a card is', () => {
  const day = (n: number) => Date.UTC(2026, 0, 1 + n, 12);
  const learned: AnkiPlace = { type: 2, queue: 2, due: 40, interval: 30 };
  const good: AnkiAnswer = { at: day(10), ease: 3, interval: 30, lastInterval: 9, factor: 2500, ms: 2000, kind: 0 };

  test('comes with its history, and since when it has one', () => {
    expect(studiedOf(learned, [good], day)).toEqual({
      state: 'review',
      dueAt: day(40),
      days: 30,
      addedAt: day(10),
      reviews: [[day(10), 3, 2000, 30]],
    });
    expect(studiedOf({ type: 0, queue: 0, due: 7, interval: 0 }, [], day)).toEqual({ state: 'new' });
  });

  test.each([
    ['suspended', { ...learned, queue: -1 }, { paused: true, state: 'review', dueAt: day(40) }],
    [
      'in a step of minutes',
      { type: 1, queue: 1, due: day(12) / 1000, interval: 0 },
      { state: 'learning', dueAt: day(12) },
    ],
    ['in a step of a day', { type: 3, queue: 3, due: 12, interval: 5 }, { state: 'learning', dueAt: day(12) }],
    ['forgotten in an old Anki', { ...learned, queue: 1, due: day(12) / 1000 }, { state: 'learning', dueAt: day(12) }],
    ['given a date by hand while new', { ...learned, interval: 0 }, { state: 'review', dueAt: day(40), days: 30 }],
    ['lent, without its date', { ...learned, due: -100_000 }, { state: 'review', dueAt: day(40), days: 30 }],
  ])('%s', (_, place, expected) => {
    expect(studiedOf(place, [good], day)).toMatchObject(expected);
  });
});
