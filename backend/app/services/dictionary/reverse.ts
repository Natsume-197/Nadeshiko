import type { DataSource } from 'typeorm';
import { isEnglishWordQuery } from '@brigadasos/nadeshiko-shared/wordQuery';
import { normalizeTerm } from './glossTerms';
import { describeWords, type DictionaryCandidate, loadWordsById } from './identify';

/**
 * English → Japanese lookup (task 62): `eat` gives 食べる, 食う, 喫する… One read of `dict.gloss_term`'s index for the
 * best words, then the card's candidates for those words only. Ranking happened when the table was built
 * (./glossTerms.ts).
 */

export const MAX_REVERSE_WORDS = 10;

/** The term an English query is looked up under, or null when the query is not one (`食べる`, a sentence). */
export function reverseTerm(query: string): string | null {
  if (!isEnglishWordQuery(query)) return null;
  return normalizeTerm(query) || null;
}

/** The singular a plural query most likely stands for (`cats` → `cat`, `berries` → `berry`); null if none. */
export function singularOf(term: string): string | null {
  if (term.includes(' ') || term.length < 4) return null;
  if (term.endsWith('ies')) return `${term.slice(0, -3)}y`;
  if (/(ses|xes|zes|ches|shes)$/.test(term)) return term.slice(0, -2);
  if (term.endsWith('s') && !term.endsWith('ss')) return term.slice(0, -1);
  return null;
}

/**
 * The nouns an adjective or verb query is also found under, since JMdict often glosses the noun: `sick` → sickness
 * (病気), `safe` → safety (安全), `marry` → marriage (結婚), `true` → truth (本当), `hungry` → hunger (空腹). English
 * suffix rules only; a guess that is no word reads an empty index range.
 */
export function derivedNounsOf(term: string): string[] {
  if (term.includes(' ') || term.length < 3) return [];
  const stem = term.endsWith('y') ? `${term.slice(0, -1)}i` : term;
  const guesses = [`${stem}ness`, `${term}ty`, `${stem}age`];
  if (term.endsWith('e')) guesses.push(`${term.slice(0, -1)}th`);
  if (term.endsWith('ry')) guesses.push(`${term.slice(0, -2)}er`);
  return [...new Set(guesses)].filter((guess) => guess !== term);
}

/** What a word found only under the singular of a plural query gives up against the query itself. */
const SINGULAR_PENALTY = 10;
/** What a word found only under a derived noun gives up: the search's own word comes first. */
const DERIVED_PENALTY = 20;

/** How far below the best word a word may score and still be shown: past it the list is only noise (`swim`: 一か八か,
 * "sink or swim"). Checked on 257 words: it never dropped the word a learner expects. */
const SHOWN_SCORE_GAP = 40;
/** Words always shown when there are that many, however far below the best. */
const MIN_SHOWN = 3;
/** A score this high is a meaning that is the search, in a word's first sense (綴る, "to write"): never cut. */
const ALWAYS_SHOWN_SCORE = 95;

/** The terms a query is looked up under, each with what a word found only there gives up. */
export function lookupTerms(term: string): Array<{ term: string; penalty: number }> {
  const singular = singularOf(term);
  return [
    { term, penalty: 0 },
    ...(singular ? [{ term: singular, penalty: SINGULAR_PENALTY }] : []),
    ...derivedNounsOf(singular ?? term).map((noun) => ({ term: noun, penalty: DERIVED_PENALTY })),
  ];
}

/**
 * The best words under any of `terms`, each word once at its best score less its term's penalty. Words far below the
 * best are left out. Each term is its own index range read of at most `limit` rows, so the extra terms cost a few
 * tiny reads: `cats` finds 猫 under `cat` before the musical キャッツ, while `glasses` keeps 眼鏡 over 硝子 (`glass`).
 */
export async function wordIdsFor(
  dataSource: DataSource,
  terms: Array<{ term: string; penalty: number }>,
  limit: number,
): Promise<number[]> {
  const rows: Array<{ word_id: number; score: number }> = await dataSource.query(
    `SELECT t.word_id, t.score - q.penalty AS score
       FROM unnest($1::varchar[], $2::real[]) AS q(term, penalty)
       CROSS JOIN LATERAL (
         SELECT word_id, score FROM dict.gloss_term g
          WHERE g.term = q.term ORDER BY g.score DESC, g.word_id LIMIT $3
       ) t`,
    [terms.map((entry) => entry.term), terms.map((entry) => entry.penalty), limit],
  );
  const best = new Map<number, number>();
  for (const row of rows) best.set(row.word_id, Math.max(row.score, best.get(row.word_id) ?? -Infinity));
  const ranked = [...best].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, limit);
  const floor = Math.min((ranked[0]?.[1] ?? 0) - SHOWN_SCORE_GAP, ALWAYS_SHOWN_SCORE);
  return ranked.filter(([, score], index) => index < MIN_SHOWN || score >= floor).map(([id]) => id);
}

/** The words an English query means, best first, as word-card candidates. Empty when nothing matches. */
export async function reverseLookup(
  dataSource: DataSource,
  query: string,
  locale: 'en' | 'es',
  limit = MAX_REVERSE_WORDS,
): Promise<DictionaryCandidate[]> {
  const term = reverseTerm(query);
  if (!term) return [];

  const ids = await wordIdsFor(dataSource, lookupTerms(term), limit);
  if (ids.length === 0) return [];

  const words = await loadWordsById(dataSource, ids);
  // No Japanese text was looked up: each word is shown under its own usual spelling.
  return describeWords(dataSource, words, { lemma: '', locale });
}
