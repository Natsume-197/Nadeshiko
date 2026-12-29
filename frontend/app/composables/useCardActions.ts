import { parseStudyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { type CardAction, type StudyCard, studyApi } from '~/utils/study';
import { CARDS_PER_REQUEST, type CardChange, type FoundWord, studyCardsApi, undoActions } from '~/utils/studyCards';

/** How long the Undo stays: taking back 500 cards should not be a race. */
const UNDO_MS = 12_000;

const countKeys = (parts: Array<{ keys: string[] }>) => parts.reduce((sum, { keys }) => sum + keys.length, 0);

/** As many in each as one request takes. */
const inParts = (keys: string[]) =>
  Array.from({ length: Math.ceil(keys.length / CARDS_PER_REQUEST) }, (_, i) => ({
    keys: keys.slice(i * CARDS_PER_REQUEST, (i + 1) * CARDS_PER_REQUEST),
  }));

/**
 * Changing any number of the reader's cards: in requests the server takes, with how far it is, and with one Undo for
 * the whole of it, in the line that says what was done. `moved` hears about a card that got another key.
 */
export function useCardActions(moved: (from: string, to: string) => unknown) {
  const { t } = useI18n();
  const { formatNumber } = useFormat();
  const user = userStore();
  const say = useActionToast();
  /** Whose page this is: the server refuses a change when someone else has signed in since. */
  const readerId = () => Number(user.userId);

  /** How many cards are done, while there are some to do. */
  const progress = ref<{ done: number; total: number } | null>(null);
  /** Goes up with every change, for whatever shows cards to read them again. */
  const changes = ref(0);

  /** Only what was done last can be taken back. */
  let forget = () => {};
  function tell(message: string, undo?: () => Promise<void>) {
    forget();
    forget = undo ? say(message, t('study.review.undo'), undo, UNDO_MS) : say(message);
  }

  /** Does one part after another, unless something is being done. Stops at the first that fails, and says so. */
  async function inTurn<Part extends { keys: string[] }>(parts: Part[], run: (part: Part) => Promise<unknown>) {
    if (progress.value) return false;
    const total = countKeys(parts);
    let count = 0;
    progress.value = { done: 0, total };
    try {
      for (const part of parts) {
        await run(part);
        count += part.keys.length;
        progress.value = { done: count, total };
      }
      return true;
    } catch (error) {
      handleApiError('study:cards-change-failed', error);
      return false;
    } finally {
      progress.value = null;
      changes.value++;
    }
  }

  async function takeBack<Part extends { keys: string[] }>(parts: Part[], run: (part: Part) => Promise<unknown>) {
    if (await inTurn(parts, run)) tell(t('study.cards.undone'));
  }

  /** Returns the cards it is done with, which are all of them unless a request failed. */
  async function act(action: CardChange, keys: string[]): Promise<string[]> {
    const reader = readerId();
    const actOn = (change: CardAction, some: string[]) => studyApi.act(change, some, reader, { existing: true });
    const acted: Array<{ keys: string[]; before: Awaited<ReturnType<typeof studyApi.act>> }> = [];
    await inTurn(inParts(keys), async (part) => {
      acted.push({ ...part, before: await actOn(action, part.keys) });
    });

    // What came through before a failure is done, and can be taken back too.
    if (acted.length === 0) return [];
    const count = acted.reduce((sum, { before }) => sum + before.cards, 0);
    posthog.capture('study_cards_changed', { action, count });
    // Nothing changed when it is done again because the first answer got lost, or when the cards are gone.
    const steps = acted
      .flatMap(({ keys: some, before }) =>
        action === 'restart'
          ? [{ keys: before.undo, run: () => studyCardsApi.undoRestarts(before.undo, reader) }]
          : undoActions(action, some, before).map((step) => ({ ...step, run: () => actOn(step.action, step.keys) })),
      )
      .filter((step) => step.keys.length > 0);
    tell(
      t(`study.cards.did.${action}`, { count: formatNumber(count) }, count),
      count > 0 && steps.length > 0 ? () => takeBack(steps, (step) => step.run()) : undefined,
    );
    return acted.flatMap((part) => part.keys);
  }

  /** Puts cards in another deck. Returns the ones it is done with, as `act` does. */
  async function toDeck(keys: string[], deck: number, name: string): Promise<string[]> {
    const reader = readerId();
    const gone: string[] = [];
    const before: Array<{ deck: number; keys: string[] }> = [];
    let count = 0;
    await inTurn(inParts(keys), async (part) => {
      const put = await studyApi.changeDeck(part.keys, deck, reader);
      gone.push(...part.keys);
      for (const { deck: from, keys: some } of put.before) {
        if (from !== null) before.push(...inParts(some).map((one) => ({ ...one, deck: from })));
      }
      count += put.cards;
    });
    if (gone.length === 0) return [];
    posthog.capture('study_cards_changed', { action: 'deck', count });
    tell(
      t('study.cards.did.deck', { count: formatNumber(count), deck: name }, count),
      count > 0 ? () => takeBack(before, (from) => studyApi.changeDeck(from.keys, from.deck, reader)) : undefined,
    );
    return gone;
  }

  /** Changes what a card shows. False when it could not be saved. */
  async function edit(key: string, change: Parameters<typeof studyApi.edit>[1]): Promise<boolean> {
    try {
      await studyApi.edit(key, change, readerId(), { existing: true });
      changes.value++;
      return true;
    } catch (error) {
      handleApiError('study:card-edit-failed', error);
      return false;
    }
  }

  /** Puts a card and its history under another word. Throws when it can not, as when that word has a card already. */
  async function move(card: StudyCard, word: FoundWord): Promise<void> {
    const reader = readerId();
    const { key } = await studyCardsApi.move(card.key, word, reader);
    posthog.capture('study_cards_changed', { action: 'move', count: 1 });
    await moved(card.key, key);
    changes.value++;

    const undo = async () => {
      const before = parseStudyCardKey(card.key);
      if (!before) return;
      const back = (await studyCardsApi.move(key, before, reader)).key;
      // The scene was of the first word, so it did not go along.
      if (card.scene) {
        await studyApi.edit(back, { segment: card.scene.segment.publicId, pinned: card.pinned }, reader, {
          existing: true,
        });
      }
      await moved(key, back);
    };
    tell(t('study.cards.did.move', { word: word.headword }), () => takeBack([{ keys: [key] }], undo));
  }

  /** Gives the word of a card a second one, by ear. */
  async function hear(card: StudyCard): Promise<void> {
    const reader = readerId();
    const { headword: word } = card.word;
    try {
      const { key, added } = await studyApi.byEar(card.key, reader);
      if (key === null) return tell(t('study.listening.none', { word }));
      if (added) posthog.capture('study_card_action', { action: 'by_ear' });
      tell(
        t(added ? 'study.listening.added' : 'study.listening.already', { word }),
        added
          ? () => takeBack([{ keys: [key] }], () => studyApi.act('remove', [key], reader, { existing: true }))
          : undefined,
      );
      changes.value++;
    } catch (error) {
      handleApiError('study:by-ear-failed', error);
    }
  }

  return { progress, changes, act, toDeck, edit, move, hear, forget: () => forget() };
}

export type CardActions = ReturnType<typeof useCardActions>;
