import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { inTransaction, insertChunks, type Queryable } from './import/db';

/**
 * The English → Japanese index (task 62): `dict.gloss_term`, every JMdict word under each English term its meanings
 * contain. Built whole from `dict.sense`, `dict.frequency` and `dict.jlpt`, so the search itself ranks nothing: it
 * reads the best rows of one term from the index.
 *
 * Terms are a meaning as a whole (`eat` for "to eat (fodder, grass, etc.)", `put into the mouth`), the state of a
 * state verb or of a person (`angry` for "to get angry", `rich` for "rich person"), the head noun of a short noun phrase (`station` for "railway station") and
 * each content word of it (`mouth`). The score mixes what a reader expects first: the meaning as a whole over a word
 * inside it, earlier senses and earlier glosses of a sense first, common, frequent and JLPT words up, old or rare
 * senses, slang, dialect, acronyms, titles and field terms down. One row per (term, word): its best score.
 */

/** Words read per page while building: their senses and rows stay small in memory. */
const PAGE_WORDS = 5_000;
/** Rows per INSERT. */
const WRITE_BATCH = 10_000;
/** A whole meaning longer than this is a description, not something anyone types. */
const MAX_TERM_LENGTH = 40;

/** Words a search never means on its own: `to`, `the`, `something`… They stay inside whole meanings. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'of',
  'in',
  'on',
  'at',
  'for',
  'with',
  'by',
  'from',
  'as',
  'or',
  'and',
  'be',
  'is',
  'are',
  'it',
  'its',
  'one',
  "one's",
  'oneself',
  'someone',
  "someone's",
  'something',
  'sth',
  'sb',
  'etc',
  'eg',
  'ie',
  'esp',
  'into',
  'onto',
  'that',
  'this',
  'which',
  'who',
  'not',
  'no',
  'very',
  'so',
  'such',
  'do',
  'have',
  'has',
  'being',
  'been',
  'kind',
  'sort',
  'type',
  'lit',
  'fig',
]);

/** A gloss that is an acronym: `CAT` is not "cat". */
const ACRONYM = /^[A-Z0-9]{2,6}$/;

/** Sense tags that send a sense down the list: words a reader is unlikely to mean. */
const DIMMED_MISC = new Set(['arch', 'obs', 'obsc', 'rare', 'dated', 'hist']);

/** Registers a learner rarely means by an English word: slang, jokes, vulgar or derogatory words (まいうー, 牛負けた). */
const MARKED_MISC = new Set(['sl', 'net-sl', 'joc', 'vulg', 'derog']);

/** Parts of speech that are names, not words: a title such as ねこふんじゃった ("Chopsticks", a piano piece). */
const NAME_POS = new Set(['work', 'unclass']);

/** "to get angry", "to be tired": the state itself (`angry`) is also what the word means. */
const STATE_VERB = /^(?:get|become|be|feel|grow) ([a-z]+)$/;

/** "rich person", "poor people": a quality and a noun that says nothing more, so the quality is what is meant. */
const QUALITY_OF = /^([a-z]+) (?:person|people|thing|things)$/;

/**
 * A meaning or a query reduced to its lookup term: lower case, no accents, no parenthesised notes, no leading
 * infinitive `to` or article (`To eat (fodder)` → `eat`, `the world` → `world`). Empty when nothing is left.
 */
export function normalizeTerm(text: string): string {
  // Innermost notes first, so nested ones go too: "dog (Canis (lupus) familiaris)" → "dog".
  let plain = text;
  for (let previous = ''; previous !== plain; ) {
    previous = plain;
    plain = plain.replace(/\([^()]*\)|\[[^[\]]*\]/g, ' ');
  }
  return plain
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9' -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:to|the|an?) /, '')
    .replace(/^[-' ]+|[-' ]+$/g, '');
}

/** The content words of a normalised meaning: the terms it is also found under. */
export function contentWords(term: string): string[] {
  const words = term.split(/[\s-]+/).map((word) => word.replace(/^'+|'+$/g, ''));
  return [...new Set(words.filter((word) => word.length >= 2 && !STOP_WORDS.has(word) && /[a-z]/.test(word)))];
}

export interface GlossMatch {
  /** How the term sits in the meaning: all of it, the state of "to get angry", the head noun of "railway station",
   * the quality of "rich person", or another word inside it. */
  match: 'whole' | 'state' | 'head' | 'quality' | 'word';
  /** The sense's position among the word's English senses, from 0. */
  senseRank: number;
  /** The gloss's position inside its sense, from 0 (`eat` is 1 in "to taste; to eat"). */
  glossRank: number;
  dimmed: boolean;
  /** The gloss narrows itself with a note: "to eat (fodder, grass, etc.)". */
  qualified: boolean;
  /** The gloss is an acronym: "CAT" is not "cat". */
  acronym: boolean;
  /** The sense is a title or a name, not a word. */
  name: boolean;
  /** The sense belongs to a field (go, computing, medicine…). */
  specialised: boolean;
  /** The sense is slang, a joke, vulgar, derogatory or a dialect's (マーサン, Okinawan). */
  marked: boolean;
  common: boolean;
  /** JLPT level, 5 (N5) to 1; null when not on the lists. */
  jlpt: number | null;
  /** Rank in our corpus, 1 the most frequent; null when never counted. */
  frequencyRank: number | null;
}

/** Ranks beyond this count as never seen. */
const RANK_FLOOR = 200_000;

/** What frequency is worth: enough that 冷たい (rank ~1,000, "cold (to the touch)") passes 冷ややか (~7,000, "cold"). */
const FREQUENCY_WEIGHT = 40;

/** What each kind of match starts from. */
const MATCH_SCORE = { whole: 100, state: 90, head: 90, quality: 90, word: 40 } as const;

/** Per JLPT level: N5 words, the first a learner meets, go up the most (走る N5 over 駆ける N1). */
const JLPT_BONUS = 2;

/** Higher is shown first. Exported for tests. */
export function glossScore(match: GlossMatch): number {
  let score = MATCH_SCORE[match.match];
  score -= 15 * Math.min(match.senseRank, 5);
  score -= 6 * Math.min(match.glossRank, 4);
  if (match.dimmed) score -= 25;
  if (match.qualified) score -= 2;
  if (match.acronym) score -= 20;
  if (match.name) score -= 30;
  if (match.specialised) score -= 10;
  if (match.marked) score -= 15;
  if (match.common) score += 15;
  if (match.jlpt !== null) score += JLPT_BONUS * match.jlpt;
  if (match.frequencyRank !== null && match.frequencyRank > 0) {
    score += FREQUENCY_WEIGHT * Math.max(0, 1 - Math.log(match.frequencyRank) / Math.log(RANK_FLOOR));
  }
  return Math.round(score * 100) / 100;
}

export interface GlossSense {
  misc: string[];
  pos?: string[];
  field?: string[];
  dialect?: string[];
  glosses: Array<{ text: string }>;
}

export interface GlossWord {
  id: number;
  common: boolean;
  frequencyRank: number | null;
  jlpt?: number | null;
  /** English senses in order. */
  senses: GlossSense[];
}

export interface GlossTermRow {
  term: string;
  word_id: number;
  score: number;
}

/**
 * The noun a short noun phrase is about: `station` in "railway station". Not for verbs ("to put into the mouth"),
 * phrases with glue words ("piece of cake") or possessives ("dog's face").
 */
function headNoun(text: string, term: string, words: string[]): string | null {
  if (/^\s*to /i.test(text) || term.includes("'")) return null;
  const parts = term.split(' ');
  if (parts.length < 2 || parts.length > 3 || parts.length !== words.length) return null;
  return parts.at(-1) ?? null;
}

/** One word's rows: each term once, with its best score. Exported for tests. */
export function glossTermRows(word: GlossWord): GlossTermRow[] {
  const best = new Map<string, number>();
  const keep = (term: string, score: number) => {
    if (term.length === 0 || term.length > MAX_TERM_LENGTH) return;
    const known = best.get(term);
    if (known === undefined || score > known) best.set(term, score);
  };

  word.senses.forEach((sense, senseRank) => {
    const dimmed = sense.misc.some((tag) => DIMMED_MISC.has(tag));
    const name = (sense.pos ?? []).some((tag) => NAME_POS.has(tag));
    const specialised = (sense.field ?? []).length > 0;
    const marked = sense.misc.some((tag) => MARKED_MISC.has(tag)) || (sense.dialect ?? []).length > 0;
    sense.glosses.forEach((gloss, glossRank) => {
      const term = normalizeTerm(gloss.text);
      if (!term) return;
      const shared = {
        senseRank,
        glossRank,
        dimmed,
        qualified: /[([]/.test(gloss.text),
        acronym: ACRONYM.test(gloss.text.trim()),
        name,
        specialised,
        marked,
        common: word.common,
        frequencyRank: word.frequencyRank,
        jlpt: word.jlpt ?? null,
      };
      keep(term, glossScore({ ...shared, match: 'whole' }));
      const words = contentWords(term);
      // A one-word meaning is already its own whole term.
      if (words.length === 1 && words[0] === term) return;
      const state = STATE_VERB.exec(term)?.[1];
      if (state && !STOP_WORDS.has(state)) keep(state, glossScore({ ...shared, match: 'state' }));
      const quality = QUALITY_OF.exec(term)?.[1];
      if (quality && !STOP_WORDS.has(quality)) keep(quality, glossScore({ ...shared, match: 'quality' }));
      // Only a sense's first meaning names what the word is: 駅 is "railway station"; 弱虫's third, "scaredy cat", is
      // no cat.
      const head = glossRank === 0 ? headNoun(gloss.text, term, words) : null;
      if (head) keep(head, glossScore({ ...shared, match: 'head' }));
      for (const inner of words) keep(inner, glossScore({ ...shared, match: 'word' }));
    });
  });

  return [...best].map(([term, score]) => ({ term, word_id: word.id, score }));
}

export interface GlossTermsReport {
  words: number;
  rows: number;
  dryRun: boolean;
}

async function wordsAfter(q: Queryable, afterId: number): Promise<GlossWord[]> {
  const words = (await q.query(
    `SELECT w.id, w.common, f.rank, j.level AS jlpt
       FROM dict.word w
       LEFT JOIN dict.frequency f ON f.word_id = w.id
       LEFT JOIN dict.jlpt j ON j.word_id = w.id
      WHERE w.source = 'jmdict' AND w.active AND w.id > $1
      ORDER BY w.id
      LIMIT $2`,
    [afterId, PAGE_WORDS],
  )) as Array<{ id: number; common: boolean; rank: number | null; jlpt: number | null }>;
  if (words.length === 0) return [];

  const senses = (await q.query(
    `SELECT word_id, misc, pos, field, dialect, glosses FROM dict.sense
      WHERE word_id = ANY($1::int[]) AND lang = 'eng'
      ORDER BY word_id, idx`,
    [words.map((word) => word.id)],
  )) as Array<{ word_id: number } & GlossSense>;
  const byWord = new Map<number, GlossSense[]>();
  for (const { word_id, ...sense } of senses) {
    const list = byWord.get(word_id);
    if (list) list.push(sense);
    else byWord.set(word_id, [sense]);
  }

  return words.map((word) => ({
    id: word.id,
    common: word.common,
    frequencyRank: word.rank,
    jlpt: word.jlpt,
    senses: byWord.get(word.id) ?? [],
  }));
}

/**
 * Replace `dict.gloss_term` in one transaction: searches keep reading the old rows until it commits. Run after a
 * JMdict import and after the frequency job, since scores use both.
 */
export async function buildGlossTerms(
  dataSource: DataSource,
  options: { dryRun?: boolean } = {},
): Promise<GlossTermsReport> {
  const report: GlossTermsReport = { words: 0, rows: 0, dryRun: options.dryRun ?? false };
  const startedAt = Date.now();

  await inTransaction(dataSource, report.dryRun, async (runner) => {
    await runner.query(`DELETE FROM dict.gloss_term`);
    let afterId = 0;
    for (;;) {
      const words = await wordsAfter(runner, afterId);
      if (words.length === 0) break;
      afterId = words[words.length - 1]?.id ?? afterId;
      const rows = words.flatMap(glossTermRows);
      report.words += words.length;
      report.rows += rows.length;
      await insertChunks(
        runner,
        `INSERT INTO dict.gloss_term (term, word_id, score)
         SELECT x.term, x.word_id, x.score FROM jsonb_to_recordset($1::jsonb) AS x(term varchar, word_id int, score real)`,
        rows,
        WRITE_BATCH,
      );
    }
  });

  logger.info({ ...report, seconds: Math.round((Date.now() - startedAt) / 1000) }, 'Gloss terms built');
  return report;
}
