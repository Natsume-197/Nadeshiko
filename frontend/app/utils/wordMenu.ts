import type { VocabStateName, WordStateInfo } from '~/composables/useVocabulary';

/** The unified word standing shown across My Vocabulary, Learn, search, media, and dictionary. */
export type WordStanding =
  'unknown' | 'mature' | 'mastered' | 'covered' | 'young' | 'learning' | 'new' | 'suspended' | 'ignored';

export const standingOf = (state: VocabStateName | 'covered' | null = null): WordStanding => {
  if (!state || state === 'unknown') return 'unknown';
  if (state === 'known') return 'mastered';
  return state;
};

export const isKnownStanding = (standing: WordStanding): boolean =>
  standing === 'mature' || standing === 'mastered' || standing === 'covered';

export const isStudyingStanding = (standing: WordStanding): boolean =>
  standing === 'young' || standing === 'learning' || standing === 'new' || standing === 'suspended';

/** What the menu of a word offers. */
export type WordChoice = 'know' | 'dontKnow' | 'ignore' | 'dontIgnore' | 'study' | 'studyAgain' | 'stop';

/** What the reader can say of a word as it stands, and what they can do about its card. */
export function wordChoices(info: WordStateInfo | undefined): { say: WordChoice[]; study: WordChoice[] } {
  const standing = standingOf(info?.state);
  const say: WordChoice[] = [
    isKnownStanding(standing) ? 'dontKnow' : 'know',
    standing === 'ignored' ? 'dontIgnore' : 'ignore',
  ];
  // The card of a deck of their Anki stops there.
  if (info?.anki) return { say, study: [] };
  if (info?.card && !info.paused && standing !== 'suspended') return { say, study: ['stop'] };
  if (!isStudyingStanding(standing)) return { say, study: ['study'] };
  // Without a card, a mark is what says that they study it: one from before, or from when they sent it to their Anki.
  return { say, study: info?.card ? ['studyAgain'] : info?.manual ? ['study', 'stop'] : ['study'] };
}
