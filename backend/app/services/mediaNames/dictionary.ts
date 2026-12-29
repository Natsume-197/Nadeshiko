import type { DataSource } from 'typeorm';
import { toHiragana } from '@app/services/parser/combine/kana';

/** What the dictionaries say about the words of one title. Readings are hiragana. */
export interface NameDictionary {
  /** The readings of a spelling as a name (JMnedict). */
  names: ReadonlyMap<string, readonly string[]>;
  /** The readings of a spelling as an ordinary word (JMdict). */
  words: ReadonlyMap<string, readonly string[]>;
  /** What an ordinary word means, in English. */
  meanings: ReadonlyMap<string, readonly string[]>;
  /** The English words a loanword stands for, by its reading: らいと is `light`. */
  loanwords: ReadonlyMap<string, readonly string[]>;
  /** How each kanji is read inside a word, and in what part of its words (0 to 1). */
  kanji: ReadonlyMap<string, ReadonlyMap<string, number>>;
}

/** Below this a gloss is a side meaning, or one word of a longer one. */
const MIN_GLOSS_SCORE = 60;

type KanjiReadings = NameDictionary['kanji'];
const kanjiReadings = new WeakMap<DataSource, Promise<KanjiReadings>>();

async function readKanjiReadings(dataSource: DataSource): Promise<KanjiReadings> {
  const rows: Array<{ kanji: string; reading: string; uses: number }> = await dataSource.query(
    `SELECT piece->>'text' AS kanji, piece->>'ruby' AS reading, count(*)::int AS uses
       FROM dict.furigana, jsonb_array_elements(segments::jsonb) AS piece
      WHERE piece->>'ruby' IS NOT NULL AND char_length(piece->>'text') = 1
      GROUP BY 1, 2`,
  );
  const readings = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const reading = toHiragana(row.reading);
    // Foreign names spelled in kanji (美玖 みっくー) say nothing about how a kanji is read.
    if (/[ーぁぃぅぇぉ]/.test(reading)) continue;
    const uses = readings.get(row.kanji) ?? new Map<string, number>();
    uses.set(reading, (uses.get(reading) ?? 0) + row.uses);
    readings.set(row.kanji, uses);
  }
  for (const uses of readings.values()) {
    const total = [...uses.values()].reduce((sum, n) => sum + n, 0);
    for (const [reading, n] of uses) uses.set(reading, n / total);
  }
  return readings;
}

/** Read once per process: it scans every name, and only the dictionary refresh changes it. */
function loadKanjiReadings(dataSource: DataSource): Promise<KanjiReadings> {
  let loading = kanjiReadings.get(dataSource);
  if (!loading) {
    loading = readKanjiReadings(dataSource);
    kanjiReadings.set(dataSource, loading);
    loading.catch(() => kanjiReadings.delete(dataSource));
  }
  return loading;
}

const uniqueHiragana = (readings: readonly string[]) => [...new Set(readings.map(toHiragana))].sort();

/** The part of the dictionaries one title needs: its `spellings`, and the English words its names may be written as. */
export async function loadNameDictionary(
  dataSource: DataSource,
  spellings: readonly string[],
  englishWords: readonly string[],
): Promise<NameDictionary> {
  const [readings, meanings, loanwords, kanji] = await Promise.all([
    dataSource.query(
      `SELECT text, source, array_agg(DISTINCT reading) AS readings FROM dict.furigana
        WHERE text = ANY($1::varchar[]) GROUP BY text, source`,
      [spellings],
    ) as Promise<Array<{ text: string; source: string; readings: string[] }>>,
    dataSource.query(
      `SELECT f.text, array_agg(DISTINCT lower(g.term)) AS terms
         FROM dict.form f JOIN dict.gloss_term g ON g.word_id = f.word_id
        WHERE f.text = ANY($1::varchar[]) AND f.active AND NOT f.kana AND g.score >= $2 GROUP BY f.text`,
      [spellings, MIN_GLOSS_SCORE],
    ) as Promise<Array<{ text: string; terms: string[] }>>,
    dataSource.query(
      `SELECT f.text, array_agg(DISTINCT g.term) AS terms
         FROM dict.gloss_term g JOIN dict.form f ON f.word_id = g.word_id
        WHERE g.term = ANY($1::varchar[]) AND g.score >= $2 AND f.text ~ '^[ァ-ヶー]+$' GROUP BY f.text`,
      [englishWords, MIN_GLOSS_SCORE],
    ) as Promise<Array<{ text: string; terms: string[] }>>,
    loadKanjiReadings(dataSource),
  ]);
  const ofSource = (source: string) =>
    new Map(readings.filter((row) => row.source === source).map((row) => [row.text, uniqueHiragana(row.readings)]));
  return {
    names: ofSource('jmnedict-furigana'),
    words: ofSource('jmdict-furigana'),
    meanings: new Map(meanings.map((row) => [row.text, row.terms])),
    loanwords: new Map(loanwords.map((row) => [toHiragana(row.text), row.terms])),
    kanji,
  };
}
