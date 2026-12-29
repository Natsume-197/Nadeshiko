import type { AnkiDeckState } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { givenInterval } from '@brigadasos/nadeshiko-shared/study';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import type { ReviewSource } from '~/composables/useReviewSession';
import { ankiDeckApi, type DeckAnswer, type DeckCard, deckCards, deckOutbox, isDeckCard } from '~/utils/ankiDeck';
import type { StudySettings } from '~/utils/study';
import { leftInAnki } from '~/utils/studyDecks';

/** Enough for a tunnel. */
const REFILL_AT = 20;

/**
 * The cards of the reader's Anki decks in a session. They are the ones Anki drew, and the answers go there with the dates
 * that are told here.
 */
export function useAnkiCards({
  reader,
  isWanted,
  only,
  session,
  onSettings,
}: {
  reader: number;
  /** The session is one of those with its cards. */
  isWanted: boolean;
  /** The only deck to study, by its number among all of theirs. */
  only?: number;
  /** The one they are in. */
  session: () => {
    current: { readonly value: { key: string } | null };
    send: () => Promise<unknown>;
    dealAgain: () => unknown;
  };
  onSettings: (settings: StudySettings) => void;
}) {
  const { cardOrigin } = useRuntimeConfig().public;
  /** Whether there is any deck to study. Null until the server is asked. */
  const isThere = ref<boolean | null>(cardOrigin ? null : false);
  /** The answer they took back was in Anki already, where it stays. */
  const tooLate = ref(false);
  /** There are answers that Anki would wait to take, in case more come. */
  let isAtIt = false;
  async function sayDone(): Promise<void> {
    if (!isAtIt) return;
    isAtIt = false;
    await session().send();
    // Without this Anki only waits half a minute more, so nobody has to hear that it failed.
    if (outbox.size === 0) await ankiDeckApi.done(reader).catch(() => {});
  }
  // They have gone somewhere else, maybe to Anki. If they come back and go on, it waits again.
  const isAway = () => document.visibilityState === 'hidden';
  const onVisibility = () => isAway() && void sayDone();
  if (import.meta.client) document.addEventListener('visibilitychange', onVisibility);

  /** Reviews on each study day of each deck, for the ones that go on the quiet days. */
  let load = new Map<number, Map<number, number>>();

  /** The card of each answer taken back. */
  const undone = new Map<string, string>();
  const outbox = deckOutbox(reader, {
    isDone: isAway,
    taken(clientId) {
      tooLate.value = true;
      if (session().current.value?.key === undone.get(clientId)) session().dealAgain();
    },
    gone: () => session().dealAgain(),
  });

  const source: ReviewSource<DeckCard, DeckAnswer> = {
    outbox,
    owns: isDeckCard,
    isOn: () => isThere.value !== false && isWanted,
    refillAt: REFILL_AT,
    async ask({ all }) {
      const { settings, ...dealt } = await ankiDeckApi.session(all, only, reader);
      onSettings(settings);
      isThere.value = dealt.ready;
      load = new Map(Object.entries(dealt.load ?? {}).map(([deck, days]) => [Number(deck), new Map(days)]));
      return { ...dealt, cards: deckCards(dealt, cardOrigin) };
    },
    contextOf({ rules, key, deck }) {
      const days = load.get(deck);
      return { rules, seed: key, load: days && ((day) => days.get(day) ?? 0) };
    },
    answered(card, schedule, given) {
      isAtIt = true;
      const { timeZone, dayStartHour } = card.rules;
      const dayOf = (at: number) => studyDayOf(at, timeZone, dayStartHour);
      const isBackToday = schedule.state !== 'review' && dayOf(schedule.dueAt) === dayOf(given.reviewedAt);
      const days = load.get(card.deck);
      if (schedule.state === 'review') days?.set(dayOf(schedule.dueAt), (days.get(dayOf(schedule.dueAt)) ?? 0) + 1);
      return {
        answer: { ...given, deck: card.deck, interval: givenInterval(schedule) },
        again: isBackToday ? { ...card, schedule } : null,
      };
    },
  };

  return {
    source,
    /** The session has its cards, as far as is known. */
    isIn: () => isThere.value === true && isWanted,
    tooLate,
    /** How the decks of their Anki are when a session ends. */
    async finish(): Promise<AnkiDeckState | null> {
      void sayDone();
      return cardOrigin ? ankiDeckApi.state().catch(() => null) : null;
    },
    /** The cards that they still have for it. `deck` is the only one of them that counts, or null when none does. */
    leftIn(state: AnkiDeckState | null, deck?: number | null): number {
      const here = (state?.decks ?? []).filter(
        ({ id, status }) => status === 'ready' && (deck === undefined || deck === id),
      );
      if (state) isThere.value = here.length > 0;
      return source.isOn() ? leftInAnki(here) : 0;
    },
    /** An answer is about to be taken back: `card` is the one it was given to. */
    takingBack: (clientId: string, card: string) => undone.set(clientId, card),
    stop() {
      document.removeEventListener('visibilitychange', onVisibility);
      void sayDone();
    },
  };
}
