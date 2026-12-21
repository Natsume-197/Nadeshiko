/**
 * A grammar lesson's name in its address (`/grammar/です`): its pattern without the leading 〜, the circled number,
 * the English note in brackets or the question mark, and only the first of several forms (`〜がある・〜がいる` is
 * `がある`). Patterns that share a name after that (two から, two が…) take a Japanese word for their sense instead,
 * from `NAME_OVERRIDES`. The name is the address, so editing a pattern moves its lesson.
 */

/** Points whose pattern alone would give the same name as another point's. Keyed by slug, which never changes. */
export const GRAMMAR_NAME_OVERRIDES: Readonly<Record<string, string>> = {
  'kara-because': 'から-理由',
  'kara-from': 'から-起点',
  'ga-but': 'が-逆接',
  'ga-subject': 'が-主語',
  'te-iru-progressive': 'ている-進行',
  'te-iru-state': 'ている-状態',
  'de-place': 'で-場所',
  'de-means': 'で-手段',
  'no-question': 'の-疑問',
  'no-possessive': 'の-所有',
  'kansai-ya': 'や-関西弁',
  potential: 'れる-可能',
  passive: 'れる-受身',
  'sou-da-looks': 'そうだ-様態',
  'sou-da-hearsay': 'そうだ-伝聞',
};

/** The level pages share the address space with the lessons (`/grammar/n4`), so no lesson may take these names. */
export const GRAMMAR_LEVEL_PARAM = /^n[1-5]$/;

export function grammarName(slug: string, pattern: string): string {
  const override = GRAMMAR_NAME_OVERRIDES[slug];
  if (override) return override;
  return pattern
    .normalize('NFC')
    .replace(/[(（][^)）]*[)）]/g, '')
    .split(/[・/／]/)[0]!
    .replace(/[①-⑳]/g, '')
    .replace(/[?？]/g, '')
    .replace(/^[〜～\s]+/, '')
    .trim()
    .replace(/\s+/g, '-');
}
