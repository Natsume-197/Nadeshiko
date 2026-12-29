import { describe, expect, test } from 'vitest';
import { settings } from '../../test/study-fixtures';
import { formatStudyDay, offersCatchUp } from './studyWorkload';

describe('meeting the reader with a calm pace', () => {
  const day = 20_522;
  const behind = { waiting: 480 };
  const offered = (options: { everything?: number; caughtUp?: number } = {}) =>
    offersCatchUp({ day, behind }, settings({ options: { ...settings().options, ...options } }));

  test('only when far more waits than a usual day', () => {
    expect(offered()).toBe(true);
    expect(offersCatchUp({ day, behind: null }, settings())).toBe(false);
  });

  test.each(['everything', 'caughtUp'] as const)('not again for a week after "%s"', (option) => {
    expect(offered({ [option]: day })).toBe(false);
    expect(offered({ [option]: day - 6 })).toBe(false);
    expect(offered({ [option]: day - 7 })).toBe(true);
  });
});

test('a study day is said without a year or a time zone that moves it', () => {
  expect(formatStudyDay(20_461, 'es')).toBe('8 de enero');
  expect(formatStudyDay(20_461, 'ja')).toBe('1月8日');
});
