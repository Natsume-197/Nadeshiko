import type { AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { ankiDeckApi } from '~/utils/ankiDeck';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import type { Deck } from '~/utils/studyDecks';
import { importSteps, undoImport } from '~/utils/studyImport/api';
import { useToastError } from '~/utils/toast';

/** How much is done of each deck that is being kept, from 0 to 1, by the number of its import. */
export const useKeptShares = () => useState<Record<string, number>>('nd-anki-keeping', () => ({}));

/** The ones that this tab follows, each with whether it came to its end. */
const followed = new Map<string, Promise<boolean>>();

/** Decks of the reader's Anki that stay only here. The server does it, as an import of cards that it has already: it goes
 * on whatever they look at meanwhile, and can be taken back like any other. */
export function useKeepDeck(decks: () => ReadonlyArray<Pick<Deck, 'name' | 'view'>>, loadAnki: () => Promise<unknown>) {
  const { t } = useI18n();
  const account = userStore();
  const study = useStudy();
  const offer = useActionToast();
  const shares = useKeptShares();
  const loadAll = () => Promise.all([study.load(), loadAnki()]);

  async function lastOf(id: string): Promise<StudyImport | null> {
    let last: StudyImport | null = null;
    for await (const now of importSteps(id)) {
      last = now;
      if (now) shares.value = { ...shares.value, [id]: now.progress };
    }
    return last;
  }
  async function say(last: StudyImport | null, name: string): Promise<void> {
    await loadAll();
    if (last?.status === 'failed') useToastError(t('ankiDeck.keep.failed'));
    if (last?.status !== 'done') return;
    posthog.capture('anki_deck_kept', { cards: last.cards });
    offer(t('ankiDeck.keep.done', { name }), t('study.review.undo'), async () => {
      if (await undoImport(last)) await loadAll();
    });
  }
  /** Until its end, which is said once. */
  function follow(id: string, name: string): Promise<boolean> {
    const known = followed.get(id);
    if (known) return known;
    const end = lastOf(id);
    const isDone = end.then((last) => last?.status === 'done');
    followed.set(id, isDone);
    void end.then((last) => say(last, name)).finally(() => followed.delete(id));
    return isDone;
  }

  // Asked for on another page, or before this one was loaded again.
  watch(
    () => decks().flatMap(({ name, view }) => (view?.leaving ? [{ id: view.leaving, name }] : [])),
    (going) => {
      for (const { id, name } of going) void follow(id, name);
    },
    { immediate: true },
  );

  /** False when it did not come to its end, for a reason that has been said. */
  async function keep({ id }: Pick<AnkiDeckView, 'id'>, name: string): Promise<boolean> {
    try {
      const { import: one } = await ankiDeckApi.keep(id, Number(account.userId));
      const isDone = follow(one.id, name);
      void loadAnki();
      return await isDone;
    } catch (error) {
      const isBusy = apiErrorStatus(error) === 409;
      handleApiError('anki-deck:not-kept', error, isBusy ? { toastKey: 'ankiDeck.keep.busy' } : {});
      return false;
    }
  }

  return { keep };
}
