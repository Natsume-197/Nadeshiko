/*
 * What a reader sees when they open a sentence's grammar, out of every point stored for it. The site lists it and
 * `npm run grammar:review` measures it, so both take it from here.
 */

export interface GrammarSpan {
  slug: string;
  b: number;
  e: number;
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

/**
 * Longer points and the ones they are built from. Every rule matches on its own, so だけでなく is also a だけ, and
 * からには a から that does not mean "because" there. Where the two overlap the part is left out: it repeats the line
 * above it, or misnames it. Elsewhere in the sentence it stays.
 */
export const BUILT_FROM: Readonly<Record<string, readonly string[]>> = {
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
  'n-datte': ['n-desu', 'datte', 'tte'],
  'n-ja-nai': ['n-desu'],
  'ni-kakatte-iru': ['te-iru'],
  'ni-kimatte-iru': ['te-iru'],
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
  'to-iwarete-iru': ['passive', 'te-iru'],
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

/** The matches of one sentence, without those that are only a piece of a longer one. */
export function withoutParts<T extends GrammarSpan>(matches: readonly T[]): T[] {
  return matches.filter(
    (part) =>
      !matches.some(
        (whole) => BUILT_FROM[whole.slug]?.includes(part.slug) === true && part.b < whole.e && whole.b < part.e,
      ),
  );
}
