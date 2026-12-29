import type { StudySource } from '~/utils/study';
import type { Deck } from '~/utils/studyDecks';

/** What changes in the decks and in their sources with a press, said and with a way back. `loadAnki` reads the decks of
 * their Anki again, for when one of them goes or comes. */
export function useDeckActions(study: ReturnType<typeof useStudy>, loadAnki: () => Promise<unknown>) {
  const { t } = useI18n();
  const offer = useActionToast();
  const { sourceName } = useStudySourceName();

  async function setActive(source: StudySource, active: boolean): Promise<void> {
    if (!(await study.setSourceActive(source.id, active))) return;
    offer(
      t(active ? 'study.source.didResume' : 'study.source.didPause', { name: sourceName(source) }),
      t('study.review.undo'),
      () => study.setSourceActive(source.id, !active),
    );
  }

  async function removeSource(source: StudySource): Promise<void> {
    if (!(await study.removeSource(source.id))) return;
    offer(t('study.source.didRemove', { name: sourceName(source) }), t('study.review.undo'), () =>
      study.restoreSource(source.id),
    );
  }

  /** False when it is still there: there are answers that would be lost, or it could not be done. */
  async function deleteDeck({ id, name, anki }: Deck, how: Parameters<typeof study.deleteDeck>[1]): Promise<boolean> {
    const gone = await study.deleteDeck(id, how);
    if (anki !== null) await loadAnki();
    if (!gone || gone === 'waiting') return false;
    offer(t('study.decks.didDelete', { name }), t('study.review.undo'), async () => {
      await study.restoreDeck(id, gone.anki);
      if (gone.anki !== null) await loadAnki();
    });
    return true;
  }

  return { setActive, removeSource, deleteDeck };
}
