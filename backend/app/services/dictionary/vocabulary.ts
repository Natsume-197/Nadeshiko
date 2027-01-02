import type { DataSource } from 'typeorm';
import { SEARCH_ONLY } from './jmdictTags';

/**
 * The JLPT vocabulary lists (task 57): every word of one JLPT level, as learners study it, sorted by how often our own
 * subtitles use it. JLPT levels come from Waller's lists (`dict.jlpt`), spellings and meanings from JMdict.
 */

export interface VocabularyWord {
  id: string;
  /** How the word is usually written: its most common kanji spelling, or kana when JMdict says it is usually kana. */
  headword: string;
  /** The kana reading, when the headword has kanji. */
  reading: string | null;
  /** The headword as JmdictFurigana splits it, ruby over each kanji run. Null for kana words and missing splits. */
  furigana: Array<{ text: string; ruby?: string }> | null;
  /** The first sense's first glosses in the requested language, English when it has none. */
  gloss: string | null;
  /** Rank in our corpus, 1 being the most frequent word; null when our subtitles barely use it. */
  frequency: number | null;
}

export const JLPT_VOCABULARY_LEVELS = [5, 4, 3, 2, 1] as const;

/** How many glosses of a word's first sense make its one-line summary. */
const GLOSSES_PER_WORD = 3;

interface VocabularyRow {
  word_id: number;
  headword: string;
  reading: string | null;
  furigana: Array<{ text: string; ruby?: string }> | null;
  glosses: Array<{ text: string }> | null;
  rank: number | null;
}

/** One line from a sense's glosses: the first few, without the repeats some Spanish senses carry. */
export function glossSummary(glosses: Array<{ text: string }> | null): string | null {
  const texts = [...new Set((glosses ?? []).map((gloss) => gloss.text.trim()).filter(Boolean))];
  return texts.length > 0 ? texts.slice(0, GLOSSES_PER_WORD).join('; ') : null;
}

/** The kanji a word is written with, or null. JMdict has some that nobody writes, only so that they can be searched: 咖哩
 * for カレー. `word` is the SQL of its id, here and below. */
export const kanjiFormSql = (word: string): string =>
  `(SELECT f.text FROM dict.form f
     WHERE f.word_id = ${word} AND NOT f.kana AND f.active AND NOT f.tags && '{${[...SEARCH_ONLY].join()}}'
     ORDER BY f.common DESC, f.idx LIMIT 1)`;
/** Whether it is usually written in kana, though it has kanji. */
export const usuallyKanaSql = (word: string): string =>
  `EXISTS (SELECT 1 FROM dict.sense s
            WHERE s.word_id = ${word} AND s.lang = 'eng' AND s.idx = 0 AND 'uk' = ANY (s.misc))`;
const kanaFormSql = (word: string): string =>
  `(SELECT f.text FROM dict.form f
     WHERE f.word_id = ${word} AND f.kana AND f.active ORDER BY f.common DESC, f.idx LIMIT 1)`;
/** A word with its kanji whenever it has them, to tell it from others that sound the same. */
export const writtenSql = (word: string): string => `COALESCE(${kanjiFormSql(word)}, ${kanaFormSql(word)})`;
/** A word as its card writes it. */
export const headwordSql = (word: string): string =>
  `COALESCE(CASE WHEN NOT ${usuallyKanaSql(word)} THEN ${kanjiFormSql(word)} END, ${kanaFormSql(word)})`;

/** How the scenes say these numbers. The dictionary has し and しち first, which are left for some counters. */
const SAID_NUMBERS: ReadonlyArray<readonly [wordId: number, reading: string]> = [
  [1_579_470, 'よん'],
  [1_319_210, 'なな'],
];
const SAID_FIRST = SAID_NUMBERS.map(([id, reading]) => `(k.word_id = ${id} AND k.text = '${reading}')`).join(' OR ');

/** The preferred kana reading of a word, matching its shown kanji form when one exists. */
export const preferredKanaSql = (word: string, kanjiForm = kanjiFormSql(word)): string =>
  `(SELECT k.text FROM dict.form k
     WHERE k.word_id = ${word} AND k.kana AND k.active
     ORDER BY (${SAID_FIRST}) DESC,
              (${kanjiForm} IS NULL OR k.applies_to_kanji = '{}' OR '*' = ANY (k.applies_to_kanji)
               OR ${kanjiForm} = ANY (k.applies_to_kanji)) DESC,
              k.common DESC, k.idx LIMIT 1)`;

/** The spelling, reading, furigana, meaning and rank query shared by the JLPT lists and the episode word lists.
 * `wordsCte` selects the `word_id`s to describe; `$2` is the sense language. Names keep their kana-only spellings. */
function summarySql(wordsCte: string, orderBy: string, episode = false): string {
  return `WITH picked AS (${wordsCte}), words AS MATERIALIZED (
       SELECT p.word_id, w.source,
              ${kanjiFormSql('p.word_id')} AS kanji_form,
              ${usuallyKanaSql('p.word_id')} AS usually_kana
         FROM picked p
         JOIN dict.word w ON w.id = p.word_id AND w.active
     ), spelled AS MATERIALIZED (
       SELECT x.word_id, x.source, x.kanji_form, x.usually_kana,
              -- The reading of the shown spelling first (a kana form can apply to some kanji forms only).
              ${preferredKanaSql('x.word_id', 'x.kanji_form')} AS kana
         FROM words x
     ), shown AS MATERIALIZED (
       SELECT s.word_id, s.source, s.kana,
              CASE WHEN s.kanji_form IS NULL OR s.usually_kana THEN s.kana ELSE s.kanji_form END AS headword,
              (s.kanji_form IS NOT NULL AND NOT s.usually_kana) AS has_kanji
         FROM spelled s
        WHERE s.kana IS NOT NULL
     )
     SELECT s.word_id, s.source, s.headword,
            CASE WHEN s.has_kanji THEN s.kana END AS reading,
            CASE WHEN s.has_kanji THEN
              (SELECT fu.segments FROM dict.furigana fu
                WHERE fu.text = s.headword AND fu.reading = s.kana AND fu.source = 'jmdict-furigana' LIMIT 1)
            END AS furigana,
            coalesce(
              (SELECT se.glosses FROM dict.sense se WHERE se.word_id = s.word_id AND se.lang = $2 ORDER BY se.idx LIMIT 1),
              (SELECT se.glosses FROM dict.sense se WHERE se.word_id = s.word_id AND se.lang = 'eng' ORDER BY se.idx LIMIT 1)
            ) AS glosses,
            fr.rank${
              episode
                ? `,
            (SELECT j.level FROM dict.jlpt j WHERE j.word_id = s.word_id) AS jlpt,
            ARRAY(SELECT DISTINCT tag FROM dict.sense se CROSS JOIN LATERAL unnest(se.pos) AS tag
                  WHERE se.word_id = s.word_id AND se.lang = 'eng' ORDER BY tag) AS pos`
                : ''
            }
       FROM shown s
       LEFT JOIN dict.frequency fr ON fr.word_id = s.word_id
      ORDER BY ${orderBy}`;
}

const senseLanguage = (locale: 'en' | 'es') => (locale === 'es' ? 'spa' : 'eng');

/** Every word of a JLPT level (5 is N5), the most frequent in our corpus first, then the rest in kana order. */
export async function jlptVocabulary(
  dataSource: DataSource,
  level: number,
  locale: 'en' | 'es',
): Promise<VocabularyWord[]> {
  const rows: VocabularyRow[] = await dataSource.query(
    summarySql(
      `SELECT j.word_id FROM dict.jlpt j JOIN dict.word w ON w.id = j.word_id AND w.source = 'jmdict' WHERE j.level = $1`,
      'fr.rank NULLS LAST, s.kana, s.word_id',
    ),
    [level, senseLanguage(locale)],
  );

  return rows.map((row) => ({
    id: `jmdict:${row.word_id}`,
    headword: row.headword,
    reading: row.reading,
    furigana: row.furigana,
    gloss: glossSummary(row.glosses),
    frequency: row.rank,
  }));
}

/** A word as a word list shows it, keyed by its dictionary id. */
export interface WordSummary extends Omit<VocabularyWord, 'id'> {
  jlpt: number | null;
  pos: string[];
  id: number;
  /** A JMnedict entry: a person's or place's name. */
  name: boolean;
}

/** The words with these dictionary ids as a list shows them; ids that are inactive or have no kana form are left
 * out. Order is not kept. */
export async function wordSummaries(
  dataSource: Pick<DataSource, 'query'>,
  wordIds: readonly number[],
  locale: 'en' | 'es',
): Promise<WordSummary[]> {
  if (wordIds.length === 0) return [];
  const rows: Array<VocabularyRow & { source: string; jlpt: number | null; pos: string[] }> = await dataSource.query(
    summarySql(`SELECT unnest($1::int[]) AS word_id`, 's.word_id', true),
    [[...new Set(wordIds)], senseLanguage(locale)],
  );
  return rows.map((row) => ({
    id: Number(row.word_id),
    headword: row.headword,
    reading: row.reading,
    furigana: row.furigana,
    gloss: glossSummary(row.glosses),
    frequency: row.rank,
    jlpt: row.jlpt,
    pos: row.pos,
    name: row.source === 'jmnedict',
  }));
}

/** How many words each JLPT level has, for the level row and the learn page. */
export async function jlptVocabularyCounts(dataSource: DataSource): Promise<Array<{ level: number; count: number }>> {
  const rows: Array<{ level: number; count: string }> = await dataSource.query(
    `SELECT j.level, count(*) AS count
       FROM dict.jlpt j
       JOIN dict.word w ON w.id = j.word_id AND w.active AND w.source = 'jmdict'
      WHERE EXISTS (SELECT 1 FROM dict.form k WHERE k.word_id = j.word_id AND k.kana AND k.active)
      GROUP BY j.level
      ORDER BY j.level DESC`,
  );
  return rows.map((row) => ({ level: Number(row.level), count: Number(row.count) }));
}
