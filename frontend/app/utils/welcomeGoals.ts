import type { StartLevel } from '@brigadasos/nadeshiko-shared/startLevels';
import {
  type DeckSettings,
  type NewSource,
  type SourceName,
  STARTER_LIST,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { type KanaScript, kanaCourse } from '@brigadasos/nadeshiko-shared/studyKana';

/** Why they learn, as the welcome asks it: more than one can be true. Only anime and the
 * JLPT have words of their own to give: manga, travel and the like are `other` until there are lists made for them. */
export const GOALS = ['anime', 'jlpt', 'fun', 'other'] as const;
export type Goal = (typeof GOALS)[number];
export const isGoal = (value: unknown): value is Goal => GOALS.some((goal) => goal === value);

/** A part of the first deck: the source as the reviews name it, and why it is there, which the welcome says. */
export interface DeckPart {
  source: SourceName;
  why: 'hiragana' | 'katakana' | 'show' | 'jlpt' | 'common';
}

/** The first words, or the most common ones after those their level already gives them; none past N2, where they are
 * all known. */
const COMMON: Record<StartLevel | 'zero', string | null> = {
  zero: STARTER_LIST,
  n5: 'common-2000',
  n4: 'common-3000',
  n3: 'common-5000',
  n2: null,
};
/** The JLPT list after the last one their level is past. */
const NEXT_JLPT: Record<StartLevel | 'zero', string> = { zero: 'n5', n5: 'n4', n4: 'n3', n3: 'n2', n2: 'n1' };

/** What goes in the first deck, in the order its words come: the shows first, as they are what they came for, then
 * the lists. Nothing twice, and the common words for everyone, as the ground under any goal. Whoever cannot read yet
 * has the courses of `kana`, by their names, before all of them: each one has its own first words. */
export function deckParts(
  goals: readonly Goal[],
  level: StartLevel | undefined,
  shows: readonly SourceName[] = [],
  kana?: Record<KanaScript, string>,
): DeckPart[] {
  const at = level ?? 'zero';
  const parts: DeckPart[] = [];
  if (kana) {
    for (const script of ['hiragana', 'katakana'] as const) {
      const kanji = { name: kana[script], unit: 'kana', characters: kanaCourse(script), skill: 'recognition' } as const;
      parts.push({ source: { kanji }, why: script });
    }
  }
  if (goals.includes('anime')) for (const source of shows) parts.push({ source, why: 'show' });
  if (goals.includes('jlpt')) parts.push({ source: { list: `jlpt-${NEXT_JLPT[at]}` }, why: 'jlpt' });
  const common = COMMON[at];
  if (common) parts.push({ source: { list: common }, why: 'common' });
  // Past N2 the common words are known: the next JLPT list stands for them, if it is not there already.
  else if (!goals.includes('jlpt')) parts.push({ source: { list: 'jlpt-n1' }, why: 'jlpt' });
  return parts;
}

/** Its parts take turns, or the second one would not come for months. Kana do not: they are what the rest is read
 * with, so they go before. */
export const deckOrder = (parts: ReadonlyArray<Pick<DeckPart, 'why'>>): NonNullable<DeckSettings['newOrder']> =>
  parts.some(({ why }) => why === 'hiragana') ? 'list' : 'turns';

export const sourceOf = ({ source }: DeckPart): NewSource => {
  if (source.kanji) return { kind: 'kanji', kanji: source.kanji };
  if (source.media) return { kind: 'media', media: source.media.publicId };
  return { kind: 'word_set', list: source.list ?? '' };
};

/** The same for a part and for the source of the deck that it became, whatever the language of its name. An episode, a
 * text or a collection that they added themselves is never a part. */
export function partKey({ source: { kanji, media, episode, list } }: Pick<DeckPart, 'source'>): string {
  if (kanji) return `kanji:${kanji.unit}:${kanji.characters}`;
  if (media) return `media:${media.publicId}${episode === undefined ? '' : `:${episode}`}`;
  return list ? `list:${list}` : '';
}

/** The name of the deck, from the first goal that says the most: its key and what it fills in. */
export function deckTitle(goals: readonly Goal[], parts: readonly DeckPart[]): { key: string; name?: string } {
  const jlpt = parts.find(({ why }) => why === 'jlpt')?.source.list;
  if (goals.includes('anime')) return { key: 'welcome.deckNames.anime' };
  if (goals.includes('jlpt') && jlpt) return { key: 'welcome.deckNames.jlpt', name: jlpt.slice(5).toUpperCase() };
  return { key: 'welcome.deckNames.fun' };
}
