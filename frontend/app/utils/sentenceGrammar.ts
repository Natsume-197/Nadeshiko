import type { SearchableGrammarLevel } from '~/utils/grammar';

/** A grammar point a sentence uses (`/api/grammar/sentence/:publicId`), and every place it uses it. */
export interface SentenceGrammarPoint {
  slug: string;
  /** What `?grammar=` takes. */
  name: string;
  pattern: string;
  meaning: string;
  level: SearchableGrammarLevel;
  spans: { b: number; e: number }[];
}

export interface SentenceGrammar {
  points: SentenceGrammarPoint[];
}

/**
 * Points nearly every sentence has: particles, the copula, demonstratives and the plain and polite endings. Listed
 * beside 〜てしまう they bury it, so a card keeps them behind a button.
 */
export const BASIC_GRAMMAR: ReadonlySet<string> = new Set([
  'adj-te',
  'da',
  'de-means',
  'de-place',
  'deshita-datta',
  'desu',
  'e-direction',
  'ga-subject',
  'i-adj-negative',
  'i-adj-past',
  'ja-nai',
  'ka-question',
  'kara-from',
  'koko-soko-asoko',
  'kono-sono-ano',
  'kore-sore-are',
  'made',
  'masen',
  'masen-deshita',
  'mashita',
  'masu',
  'mo',
  'na-adjective',
  'nai-form',
  'ne',
  'ni-target',
  'no-possessive',
  'ta-past',
  'te-and',
  'to-and-with',
  'wa-topic',
  'wo',
  'ya',
  'yo',
]);

const answers = new Map<string, Promise<SentenceGrammarPoint[]>>();

/**
 * A sentence's grammar, asked for once per page visit. Called ahead of the tap (hover, focus, touch) so the list is
 * usually there when it opens; a failure is forgotten, so opening it again asks again.
 */
export function loadSentenceGrammar(publicId: string): Promise<SentenceGrammarPoint[]> {
  const known = answers.get(publicId);
  if (known) return known;
  const answer = $fetch<SentenceGrammar>(`/api/grammar/sentence/${publicId}`, { retry: 0 }).then(
    ({ points }) => points,
  );
  answers.set(publicId, answer);
  answer.catch(() => answers.delete(publicId));
  return answer;
}

/** Forget one sentence's grammar: its text was edited. */
export function forgetSentenceGrammar(publicId: string): void {
  answers.delete(publicId);
}
