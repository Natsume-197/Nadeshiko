/**
 * Up to its revision 7 our parser read every 私 as わたくし, so sentences, marks and cards from then have that entry. The
 * actors say わたし, and that is the word to learn. Only this one is common enough to matter among the first 3,000 words
 * (checked 2026-12-22).
 */
const SPOKEN = new Map([[2_842_390, 1_311_110]]);
const COUNTED_AS = new Map([...SPOKEN].map(([counted, spoken]) => [spoken, counted]));

/** The word to study for a word id that comes from the subtitles. */
export const spokenWord = (wordId: number): number => SPOKEN.get(wordId) ?? wordId;

/** Postgres expression matching `spokenWord`. */
export const spokenWordSql = (expr: string): string =>
  `CASE ${[...SPOKEN].map(([counted, spoken]) => `WHEN ${expr} = ${counted} THEN ${spoken}`).join(' ')} ELSE ${expr} END`;

/** The ids our subtitles count a word under. */
export function countedAs(wordId: number): number[] {
  const counted = COUNTED_AS.get(wordId);
  return counted === undefined ? [wordId] : [wordId, counted];
}
