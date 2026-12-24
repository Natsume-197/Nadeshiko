import { type GrammarSpan, withoutParts } from '@brigadasos/nadeshiko-shared/grammarPanel';
import type { SentenceGrammarPoint } from '~/utils/sentenceGrammar';
import type { SearchableGrammarPoint } from './grammarDirectory';

/**
 * A sentence's stored matches, already in sentence order, as the points a reader sees. A slug that
 * several lessons search as (〜ている ① and ②, both `te-iru`) is one point: the rule cannot tell which of them this
 * sentence is, so it is named without the number and with both meanings.
 */
export function sentenceGrammarPoints(
  matches: readonly GrammarSpan[],
  catalog: readonly SearchableGrammarPoint[],
): SentenceGrammarPoint[] {
  const senses = new Map<string, SearchableGrammarPoint[]>();
  for (const point of catalog) senses.set(point.searchSlug, [...(senses.get(point.searchSlug) ?? []), point]);

  const points = new Map<string, SentenceGrammarPoint>();
  for (const { slug, b, e } of withoutParts(matches)) {
    const found = points.get(slug);
    if (found) {
      found.spans.push({ b, e });
      continue;
    }
    const [first, ...others] = senses.get(slug) ?? [];
    if (!first) continue;
    points.set(slug, {
      slug,
      name: first.name,
      pattern: others.length ? first.pattern.replace(/\s*[①-⑳]/gu, '') : first.pattern,
      meaning: [first, ...others]
        .map((point) => point.meaning)
        .filter(Boolean)
        .join('; '),
      level: first.level,
      spans: [{ b, e }],
    });
  }
  return [...points.values()];
}
