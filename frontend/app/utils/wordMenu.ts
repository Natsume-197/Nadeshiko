import type { VocabStateName, WordStateInfo } from '~/composables/useVocabulary';

/** How a word stands, as the reader sees it: whether its card was reviewed already is not something they have to know. */
export type WordStanding = 'unknown' | 'known' | 'covered' | 'studying' | 'ignored';

export const standingOf = (state: VocabStateName | 'covered' | null = null): WordStanding =>
  state === 'learning' || state === 'new' ? 'studying' : (state ?? 'unknown');

/** What the menu of a word offers. */
export type WordChoice = 'know' | 'dontKnow' | 'ignore' | 'dontIgnore' | 'study' | 'studyAgain' | 'stop';

/** What the reader can say of a word as it stands, and what they can do about its card. */
export function wordChoices(info: WordStateInfo | undefined): { say: WordChoice[]; study: WordChoice[] } {
  const standing = standingOf(info?.state);
  const say: WordChoice[] = [
    standing === 'known' || standing === 'covered' ? 'dontKnow' : 'know',
    standing === 'ignored' ? 'dontIgnore' : 'ignore',
  ];
  // The card of a deck of their Anki stops there.
  if (info?.anki) return { say, study: [] };
  if (info?.card && !info.paused) return { say, study: ['stop'] };
  if (standing !== 'studying') return { say, study: ['study'] };
  // Without a card, a mark is what says that they study it: one from before, or from when they sent it to their Anki.
  return { say, study: info?.card ? ['studyAgain'] : info?.manual ? ['study', 'stop'] : ['study'] };
}
