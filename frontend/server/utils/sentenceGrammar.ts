import type { SentenceGrammarPoint } from '~/utils/sentenceGrammar';
import type { SearchableGrammarPoint } from './grammarDirectory';

/**
 * Longer points and the ones they are built from. Every rule matches on its own, so だけでなく is also a だけ, and
 * からには a から that does not mean "because" there. Inside the longer point's stretch the part is not listed: it
 * repeats the line above it, or misnames it. Elsewhere in the sentence it still is.
 */
const BUILT_FROM: Record<string, readonly string[]> = {
  'ba-hodo': ['ba', 'hodo'],
  'ba-yokatta': ['ba', 'tara-ii'],
  'bakari-de-naku': ['bakari'],
  'bakari-ni': ['bakari'],
  'beki-de-wa-nai': ['beki'],
  'causative-passive': ['causative', 'passive'],
  'dake-de-naku': ['dake'],
  'dake-shika': ['dake', 'shika-nai'],
  'ikura-demo': ['temo'],
  'ja-aru-maishi': ['mai', 'shi'],
  'ka-no-you-da': ['you-da'],
  'kara-koso': ['kara-because', 'koso'],
  'kara-ni-wa': ['kara-because'],
  'kara-to-itte': ['kara-because'],
  'marude-you-da': ['you-da'],
  'mono-nara': ['nara'],
  'n-da-kedo': ['n-desu', 'kedo'],
  'n-datte': ['n-desu', 'datte'],
  'n-ja-nai': ['n-desu'],
  'nai-koto-wa-nai': ['koto-wa-nai'],
  'nai-uchi-ni': ['uchi-ni'],
  'naide-kudasai': ['naide', 'te-kudasai'],
  'nakereba-naranai': ['nakereba-ikenai', 'ba'],
  'nakutemo-ii': ['te-mo-ii', 'temo', 'nakute'],
  'o-kudasai': ['imperative'],
  'sae-ba': ['sae', 'ba'],
  'sasete-kudasai': ['causative', 'te-kudasai'],
  'sasete-morau': ['causative', 'te-morau'],
  'tara-dou': ['tara'],
  'tara-ii': ['tara', 'ba'],
  'tatoe-temo': ['temo'],
  'te-iru-tokoro-da': ['te-iru', 'tokoro-da'],
  'te-kara-de-naito': ['te-kara', 'naito'],
  'te-kurenai': ['te-kureru'],
  'te-mo-ii': ['temo'],
  'teiru-baai-janai': ['te-iru'],
  'temo-kamawanai': ['temo'],
  'to-iu-koto': ['to-iu'],
  'to-iu-koto-da': ['to-iu', 'to-iu-koto', 'koto-da'],
  'to-iu-no-wa': ['to-iu'],
  'to-iu-yori': ['to-iu'],
  'tokoro-datta': ['tokoro-da'],
  'you-na-ki-ga-suru': ['you-da', 'ga-suru'],
  'you-to-omou': ['volitional', 'to-omou'],
  'you-to-shinai': ['volitional'],
  'you-to-suru': ['volitional'],
};

type Match = { slug: string; b: number; e: number };

const isPartOf = (part: Match, whole: Match) =>
  whole.b <= part.b && part.e <= whole.e && BUILT_FROM[whole.slug]?.includes(part.slug) === true;

/**
 * A sentence's stored matches, already in sentence order, as the points a reader sees. A slug that
 * several lessons search as (〜ている ① and ②, both `te-iru`) is one point: the rule cannot tell which of them this
 * sentence is, so it is named without the number and with both meanings.
 */
export function sentenceGrammarPoints(
  matches: readonly Match[],
  catalog: readonly SearchableGrammarPoint[],
): SentenceGrammarPoint[] {
  const senses = new Map<string, SearchableGrammarPoint[]>();
  for (const point of catalog) senses.set(point.searchSlug, [...(senses.get(point.searchSlug) ?? []), point]);

  const points = new Map<string, SentenceGrammarPoint>();
  for (const match of matches) {
    if (matches.some((other) => isPartOf(match, other))) continue;
    const { slug, b, e } = match;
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
