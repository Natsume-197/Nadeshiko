// The kanji index page's groups (task 44).

export interface KanjiIndexEntry {
  character: string;
  grade: number | null;
  jlpt: number | null;
  /** Kanji Kentei level as the source writes it: `10級`…`3級`, `準2級`, `2級`, `準1級`, `1級`. */
  kanken: string | null;
  strokeCount: number;
  frequency: number | null;
  reading: string | null;
  meaning: string | null;
  /** Every reading and English meaning, for the search; the page itself gets only the ones above. */
  readings: string[];
  meanings: string[];
}

export const KANJI_INDEX_GROUPINGS = ['jlpt', 'grade', 'kanken', 'strokes'] as const;
export type KanjiIndexGrouping = (typeof KANJI_INDEX_GROUPINGS)[number];

/** A grouping named in a query string, or JLPT, the default. */
export function kanjiIndexGrouping(value: unknown): KanjiIndexGrouping {
  return (KANJI_INDEX_GROUPINGS as readonly unknown[]).includes(value) ? (value as KanjiIndexGrouping) : 'jlpt';
}

export interface KanjiIndexGroup {
  /**
   * `n5`…`n1` and `none` by JLPT; `g1`…`g6`, `secondary` (the rest of the jōyō list) and `other` by grade;
   * `k10`…`k3`, `kp2`, `k2`, `kp1`, `k1` (`kp` is 準) and `knone` by Kanji Kentei; `s1`, `s2`… by stroke count.
   */
  id: string;
  kanji: KanjiIndexEntry[];
}

/** The Kanji Kentei levels, easiest first, as group ids and as the source writes them. */
export const KANKEN_LEVELS: ReadonlyArray<{ id: string; level: string }> = [
  ...[10, 9, 8, 7, 6, 5, 4, 3].map((n) => ({ id: `k${n}`, level: `${n}級` })),
  { id: 'kp2', level: '準2級' },
  { id: 'k2', level: '2級' },
  { id: 'kp1', level: '準1級' },
  { id: 'k1', level: '1級' },
];

/** The list split into groups, easiest first, keeping the list's order (grade, then frequency) inside each. Empty
 *  groups are left out. */
export function kanjiIndexGroups(list: KanjiIndexEntry[], by: KanjiIndexGrouping): KanjiIndexGroup[] {
  const groups: KanjiIndexGroup[] = [];
  if (by === 'jlpt') {
    for (const level of [5, 4, 3, 2, 1]) groups.push({ id: `n${level}`, kanji: list.filter((k) => k.jlpt === level) });
    groups.push({ id: 'none', kanji: list.filter((k) => k.jlpt === null) });
  } else if (by === 'grade') {
    for (const grade of [1, 2, 3, 4, 5, 6]) {
      groups.push({ id: `g${grade}`, kanji: list.filter((k) => k.grade === grade) });
    }
    groups.push({ id: 'secondary', kanji: list.filter((k) => k.grade === 8) });
    groups.push({ id: 'other', kanji: list.filter((k) => k.grade === null || k.grade > 8) });
  } else if (by === 'kanken') {
    for (const { id, level } of KANKEN_LEVELS) groups.push({ id, kanji: list.filter((k) => k.kanken === level) });
    const known = new Set(KANKEN_LEVELS.map(({ level }) => level));
    groups.push({ id: 'knone', kanji: list.filter((k) => k.kanken === null || !known.has(k.kanken)) });
  } else {
    const counts = [...new Set(list.map((k) => k.strokeCount))].sort((a, b) => a - b);
    for (const count of counts) groups.push({ id: `s${count}`, kanji: list.filter((k) => k.strokeCount === count) });
  }
  return groups.filter((group) => group.kanji.length > 0);
}
