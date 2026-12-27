import { describe, expect, test } from 'vitest';
import {
  agoText,
  axisTop,
  dayBars,
  dayNames,
  daysText,
  lengthText,
  mondayOf,
  newYear,
  reaches,
  sideText,
  spanText,
  yearOf,
} from './studyStats';

/** 10 March 2026, a Tuesday. */
const DAY = 20_522;
/** Some spaces of these texts are thin or do not break. */
const plain = (text: string) => text.replace(/\s+/g, ' ');

describe('the side of a chart', () => {
  test('ends at a round number whose half is whole', () => {
    expect([[], [0], [1], [3], [5], [7], [11], [21], [61], [81], [105], [205], [17_617]].map(axisTop)).toEqual([
      2, 2, 2, 4, 6, 8, 20, 30, 80, 100, 150, 300, 20_000,
    ]);
  });

  test('says its two numbers in the same way, short from ten thousand on', () => {
    expect([sideText(8000, 8000, 'en'), sideText(4000, 8000, 'en')]).toEqual(['8,000', '4,000']);
    expect([sideText(15_000, 15_000, 'en'), sideText(7500, 15_000, 'en')]).toEqual(['15K', '7.5K']);
    expect(plain(sideText(15_000, 15_000, 'es'))).toBe('15 mil');
  });
});

describe('the bars of some days', () => {
  test('have the cards of their days, and what is before or after them is left out', () => {
    expect(
      dayBars(
        [
          [-1, 9],
          [0, 5],
          [6, 1],
          [7, 2],
          [14, 9],
        ],
        0,
        { span: 7, points: 2 },
      ),
    ).toEqual([
      { from: 0, to: 6, cards: 6 },
      { from: 7, to: 13, cards: 2 },
    ]);
  });

  test('a share of the cards is reached at the day of the last one of them', () => {
    const spread: Array<[number, number]> = [
      [1, 50],
      [10, 45],
      [900, 5],
    ];
    expect([0.5, 0.51, 0.95, 1].map((share) => reaches(spread, share))).toEqual([1, 10, 10, 900]);
    expect(reaches([], 0.5)).toBe(0);
  });
});

describe('a length of days', () => {
  test('is said in the unit that fits it, in the language of the page', () => {
    expect([1, 29, 30, 52, 359, 365, 1000].map((days) => daysText(days, 'en'))).toEqual([
      '1 day',
      '29 days',
      '1 month',
      '1.7 months',
      '11.8 months',
      '1 year',
      '2.7 years',
    ]);
    expect([lengthText(5, 'week', 'en'), lengthText(5.27, 'year', 'es')]).toEqual(['5 weeks', '5,3 años']);
  });

  test('can be one that went by or one to come', () => {
    expect([-30, 30, -364, 4000].map((days) => agoText(days, 'en'))).toEqual([
      '1 month ago',
      'in 1 month',
      '1 year ago',
      'in 11 years',
    ]);
    expect(agoText(-90, 'es')).toBe('hace 3 meses');
  });

  test('from one to another has one unit, of the width of what it covers', () => {
    const texts = [
      [3, 3],
      [4, 6],
      [85, 91],
      [57, 84],
      [366, 547],
    ].map(([from = 0, to = 0]) => plain(spanText(from, to, 'en')));
    expect(texts).toEqual(['3 days', '4–6 days', '85–91 days', '1.9–2.8 months', '1–1.5 years']);
  });
});

describe('the names of days', () => {
  const names = dayNames('en');
  const span = (from: number, to: number) => plain(names.span(from, to, DAY));

  test('are the same wherever the reader is, in the language of the page', () => {
    expect(names.long(DAY)).toBe('Tuesday, March 10');
    expect(names.month(DAY)).toBe('Mar');
    expect(dayNames('es').span(DAY, DAY, DAY)).toBe('10 mar');
    expect(dayNames('ja').long(DAY)).toBe('3月10日火曜日');
  });

  test('have the year only when they are far from today', () => {
    expect(span(DAY, DAY)).toBe('Mar 10');
    expect(span(DAY - 6, DAY)).toBe('Mar 4 – 10');
    expect(span(DAY - 13, DAY)).toBe('Feb 25 – Mar 10');
    // Both years would be said here by the browser.
    expect(span(DAY - 72, DAY - 66)).toBe('Dec 28 – Jan 3');
    expect(span(DAY - 400, DAY - 394)).toBe('Feb 3 – 9, 2025');
    expect(span(DAY - 400, DAY - 400)).toBe('Feb 3, 2025');
  });

  test('know their week and their year', () => {
    expect([DAY - 2, DAY - 1, DAY, DAY + 5].map(mondayOf)).toEqual([DAY - 8, DAY - 1, DAY - 1, DAY - 1]);
    expect([yearOf(DAY), newYear(2026)]).toEqual([2026, DAY - 68]);
    expect(yearOf(newYear(2026) - 1)).toBe(2025);
  });
});
