import { describe, expect, it } from 'vitest';
import { kanjiIndexGrouping, kanjiIndexGroups } from './kanjiIndex';

const kanji = (
  character: string,
  grade: number | null,
  jlpt: number | null,
  kanken: string | null = null,
  strokeCount = 1,
) => ({
  character,
  grade,
  jlpt,
  kanken,
  strokeCount,
  frequency: null,
  reading: null,
  meaning: null,
  readings: [],
  meanings: [],
});

const LIST = [
  kanji('日', 1, 5, '10級', 4),
  kanji('本', 1, 5, '10級', 5),
  kanji('食', 2, 5, '9級', 9),
  kanji('憂', 8, 1, '準2級', 15),
  kanji('鬱', 8, null, '2級', 29),
  kanji('飢', null, 1, null, 10),
];

describe('kanjiIndexGroups', () => {
  it('splits by JLPT, easiest first, with the jōyō kanji no list names last', () => {
    expect(kanjiIndexGroups(LIST, 'jlpt').map((g) => [g.id, g.kanji.map((k) => k.character).join('')])).toEqual([
      ['n5', '日本食'],
      ['n1', '憂飢'],
      ['none', '鬱'],
    ]);
  });

  it('splits by school grade, then the rest of the jōyō list, then everything else', () => {
    expect(kanjiIndexGroups(LIST, 'grade').map((g) => [g.id, g.kanji.map((k) => k.character).join('')])).toEqual([
      ['g1', '日本'],
      ['g2', '食'],
      ['secondary', '憂鬱'],
      ['other', '飢'],
    ]);
  });

  it('splits by Kanji Kentei level, 10級 first and 準 before its level, with kanji it does not test last', () => {
    expect(kanjiIndexGroups(LIST, 'kanken').map((g) => [g.id, g.kanji.map((k) => k.character).join('')])).toEqual([
      ['k10', '日本'],
      ['k9', '食'],
      ['kp2', '憂'],
      ['k2', '鬱'],
      ['knone', '飢'],
    ]);
  });

  it('splits by stroke count, fewest first', () => {
    expect(kanjiIndexGroups(LIST, 'strokes').map((g) => [g.id, g.kanji.map((k) => k.character).join('')])).toEqual([
      ['s4', '日'],
      ['s5', '本'],
      ['s9', '食'],
      ['s10', '飢'],
      ['s15', '憂'],
      ['s29', '鬱'],
    ]);
  });

  it('reads an unknown grouping as JLPT', () => {
    expect(kanjiIndexGrouping('kanken')).toBe('kanken');
    expect(kanjiIndexGrouping('radical')).toBe('jlpt');
    expect(kanjiIndexGrouping(undefined)).toBe('jlpt');
  });
});
