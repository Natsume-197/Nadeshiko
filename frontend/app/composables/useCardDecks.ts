import type { StudyDeck } from '~/utils/study';
import type { CardPage } from '~/utils/studyCards';

/** A deck of the reader, with how many cards of what they look for it has. */
export interface CardDeck {
  id: number;
  name: string;
  cards: number;
}

/** The decks a card can be in, in their order. */
export function useCardDecks(study: () => readonly StudyDeck[], found: Ref<CardPage | null>) {
  const decks = computed((): CardDeck[] => {
    const counts = new Map(found.value?.decks.map(({ deck, cards }) => [deck, cards]));
    return study().map(({ id, name }) => ({ id, name, cards: counts.get(id) ?? 0 }));
  });
  const names = computed(() => new Map(decks.value.map(({ id, name }) => [id, name])));
  return { decks, nameOf: (id: number | null) => (id === null ? '' : (names.value.get(id) ?? '')) };
}
