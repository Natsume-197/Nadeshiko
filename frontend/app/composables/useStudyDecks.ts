import type { StudySummary } from '~/utils/study';
import { allToday, type Deck, decksOf } from '~/utils/studyDecks';

/** The decks of the reader, and what there is today in all of them. */
export function useStudyDecks(summary: Ref<StudySummary | null>) {
  const { decks: views, kept } = useKnownAnkiDeck();
  return {
    decks: computed((): Deck[] => (summary.value ? decksOf(summary.value, views.value, kept.value) : [])),
    today: computed(() => (summary.value ? allToday(summary.value, views.value) : null)),
  };
}
