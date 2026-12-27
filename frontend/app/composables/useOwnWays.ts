import { inject, type InjectionKey, provide } from 'vue';
import type { DeckSettings } from '~/utils/study';
import type { Deck } from '~/utils/studyDecks';

/** The decks that have a setting their own way, for its line in the settings of all of them to lead there. */
export interface OwnWays {
  decksWith: (setting: keyof DeckSettings) => Deck[];
  open: (deck: Deck) => void;
}

const OWN_WAYS: InjectionKey<OwnWays> = Symbol('own-ways');

export const provideOwnWays = (ways: OwnWays) => provide(OWN_WAYS, ways);
export const useOwnWays = () => inject(OWN_WAYS, null);
