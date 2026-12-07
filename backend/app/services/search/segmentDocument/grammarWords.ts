import type { SlimToken } from '@app/models/Segment';
import type { GrammarMatch } from '@app/services/grammar/matcher';
import { attributeToken, type WordAttributionLookup } from './wordAttribution';

export const grammarWordKey = (slug: string, word: string): string => `${slug}:${word.normalize('NFKC').trim()}`;

/** The lexical host at the beginning of a matched construction. Never borrow a word from later in the sentence.
 * A particle-only rule may start immediately after its host (e.g. けど); do not cross punctuation or whitespace. */
export function grammarHost(tokens: readonly SlimToken[], match: GrammarMatch): SlimToken | undefined {
  const at = tokens.findIndex((token) => token.b <= match.b && token.e > match.b);
  if (at < 0) return undefined;
  const token = tokens[at];
  if (!token) return undefined;
  const lexical = (t: SlimToken) =>
    ['verb', 'adj', 'noun', 'pron', 'adv', 'exp'].includes(t.pt ?? '') ||
    (!t.pt && /^(動詞|形容詞|形状詞|名詞|代名詞|副詞)/u.test(t.p));
  if (lexical(token)) return token;
  const previous = tokens[at - 1];
  return previous && previous.e === token.b && lexical(previous) ? previous : undefined;
}

/** Include dictionary spellings of this host only: 分かる and わかる must find the same construction. */
export function grammarHostWords(token: SlimToken, lookup?: WordAttributionLookup): string[] {
  const lemma = token.inflection?.base || token.d;
  const words = new Set([lemma]);
  if (lookup) {
    const id = attributeToken({ ...token, d: lemma }, lookup);
    if (id !== null) for (const form of lookup.words.get(id)?.formTexts ?? []) words.add(form);
  }
  return [...words].filter(Boolean);
}

export function extractGrammarWordKeys(
  tokens: readonly SlimToken[],
  matches: readonly GrammarMatch[],
  lookup?: WordAttributionLookup,
): string[] {
  const keys = new Set<string>();
  for (const match of matches) {
    const host = grammarHost(tokens, match);
    if (host) for (const word of grammarHostWords(host, lookup)) keys.add(grammarWordKey(match.slug, word));
  }
  return [...keys].sort();
}
