import { kanjiTarget } from '@brigadasos/nadeshiko-shared/study';
import {
  isKanaUnit,
  KANA_MARKS,
  type KanaScript,
  kanaRows,
  kanaUnits,
  scriptOf,
} from '@brigadasos/nadeshiko-shared/studyKana';
import type { KanjiSelection } from '@brigadasos/nadeshiko-shared/studyApi';
import type { DataSource } from 'typeorm';
import { wordSummaries } from '../dictionary/vocabulary';
import { spokenWord } from './spokenWords';

/** A word written only in kana, as the study card shows it. */
interface KanaWord {
  id: number;
  spelling: string;
  units: string[];
  score: number;
}

export type KanaIndex = Record<KanaScript, KanaWord[]>;

const ONLY_HIRAGANA = /^[ぁ-ゖー]+$/u;
const ONLY_KATAKANA = /^[ァ-ヺー]+$/u;

/** Common words that are written in kana: those without kanji, and those whose kanji nobody uses (ありがとう). Names,
 * particles, affixes and old words are left out, as they make poor first words to read. */
export async function kanaVocabulary(db: DataSource, counts: ReadonlyMap<number, number>): Promise<KanaIndex> {
  const rows: Array<{ id: number; spelling: string; common: boolean; rank: number | null }> = await db.query(`
    SELECT w.id, k.text AS spelling, w.common, freq.rank
      FROM dict.word w
      JOIN LATERAL (SELECT text FROM dict.form
                     WHERE word_id = w.id AND active AND kana ORDER BY common DESC, idx LIMIT 1) k ON true
      JOIN dict.sense s ON s.word_id = w.id AND s.lang = 'eng' AND s.idx = 0
      LEFT JOIN dict.frequency freq ON freq.word_id = w.id
     WHERE w.active AND w.source = 'jmdict'
       AND (w.common OR freq.rank <= 20000)
       AND ('uk' = ANY (s.misc) OR NOT EXISTS (
             SELECT 1 FROM dict.form f WHERE f.word_id = w.id AND f.active AND NOT f.kana))
       AND NOT s.misc && '{arch,obs,rare,vulg,X}'
       AND coalesce(s.pos[1], '') NOT IN
           ('suf','pref','n-suf','n-pref','ctr','prt','aux','aux-v','aux-adj','exp','conj','cop')`);
  const index: KanaIndex = { hiragana: [], katakana: [] };
  for (const { id, spelling, common, rank } of rows) {
    if (spokenWord(id) !== id) continue;
    const script: KanaScript | null = ONLY_HIRAGANA.test(spelling)
      ? 'hiragana'
      : ONLY_KATAKANA.test(spelling)
        ? 'katakana'
        : null;
    if (!script) continue;
    const units = kanaUnits(spelling);
    // One kana is a sound more than a word, and long ones are hard to read on the first day.
    if (units.length < 2 || units.length > 6 || !units.every((unit) => isKanaUnit(unit) || KANA_MARKS.has(unit)))
      continue;
    const scenes = counts.get(id) ?? 0;
    const frequency = rank ? Math.max(0, Math.log2(50000 / rank)) : 0;
    // A word with scenes is what this site has to give: it goes first when it is about as common.
    const said = scenes > 0 ? 2 + Math.min(6, Math.log2(1 + scenes)) : 0;
    const score = frequency + said + (common ? 2 : 0) - Math.max(0, units.length - 4) * 1.5;
    index[script].push({ id, spelling, units, score });
  }
  for (const script of ['hiragana', 'katakana'] as const)
    index[script].sort((a, b) => b.score - a.score || a.id - b.id);
  return index;
}

/** Words after each row of a course, at most so many. */
const WORDS_PER_ROW = 3;
/** Words of each row that are looked up, to check that the card shows them in kana. */
const SHORTLIST = 20;

/** The row of each kana. */
const ROW_OF = new Map(
  (['hiragana', 'katakana'] as const).flatMap((script) =>
    kanaRows(script).flatMap((row) => row.units.map((unit) => [unit, `${script}:${row.id}`] as const)),
  ),
);

/**
 * What a course of kana teaches, in order: a row's sounds, then a few words of scenes written only with the kana known
 * until then, the new row's among them, as nothing should be read before it is taught. With both skills, writing a row
 * comes after reading it.
 */
export async function selectKana(
  db: DataSource,
  index: KanaIndex,
  { characters, skill }: Pick<KanjiSelection, 'characters' | 'skill'>,
): Promise<number[]> {
  const rows: string[][] = [];
  /** The place of the row from which each kana and each mark is known. */
  const knownAt = new Map<string, number>();
  for (const unit of kanaUnits(characters)) {
    if (KANA_MARKS.has(unit)) {
      knownAt.set(unit, rows.length);
      continue;
    }
    const last = rows.at(-1);
    if (last && ROW_OF.get(last[0] ?? '') === ROW_OF.get(unit)) last.push(unit);
    else rows.push([unit]);
    knownAt.set(unit, rows.length - 1);
  }

  // Each word goes to the first row after which it can be read, the best ones first.
  const lists = rows.map((): KanaWord[] => []);
  for (const script of new Set(rows.flat().map(scriptOf))) {
    for (const word of index[script]) {
      const at = Math.max(...word.units.map((unit) => knownAt.get(unit) ?? Number.POSITIVE_INFINITY));
      const list = lists[at];
      if (!list || list.length >= SHORTLIST || !word.units.some((unit) => rows[at]?.includes(unit))) continue;
      list.push(word);
    }
  }
  // Only the ones that the card would show in kana: an exact headword, so that 有難う never stands for ありがとう.
  const ids = lists.flat().map((word) => word.id);
  const shown = new Map((await wordSummaries(db, ids, 'en')).map((word) => [word.id, word.headword]));

  const targets = (row: string[], how: 'writing' | 'recognition') => row.map((unit) => kanjiTarget(unit, how));
  return rows.flatMap((row, i) => [
    ...targets(row, skill === 'writing' ? 'writing' : 'recognition'),
    ...(lists[i] ?? [])
      .filter((word) => shown.get(word.id) === word.spelling)
      .slice(0, WORDS_PER_ROW)
      .map((word) => word.id),
    ...(skill === 'both' ? targets(row, 'writing') : []),
  ]);
}
