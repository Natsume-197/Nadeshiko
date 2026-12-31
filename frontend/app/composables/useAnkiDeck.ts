import type { AnkiDeckState, AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { useIntervalFn } from '@vueuse/core';
import { ankiDeckApi, type DeckAnswer, deckOutbox } from '~/utils/ankiDeck';
import { handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { changesDone, readingsOfPage } from '~/utils/studyChanges';
import { deliverInTurn } from '~/utils/studyQueue';

/** How often to look, while the reader waits for their Anki. */
const LOOK_EVERY_MS = 2_000;
/** While its files come, which takes minutes, or days if they do not open it. */
const LOOK_AT_FILES_MS = 10_000;

/** The decks as they were last read, for who does not ask for it: nobody else's, and null until it is known. */
export function useKnownAnkiDeck() {
  const account = userStore();
  const { cardOrigin, ankiAddon } = useRuntimeConfig().public;
  const state = useState<(AnkiDeckState & { reader: string | null }) | null>('nd-anki-deck', () => null);
  const known = computed(() => (state.value?.reader === account.userId ? state.value : null));
  const decks = computed(() => known.value?.decks ?? []);
  const kept = computed(() => known.value?.kept ?? []);
  /** Whether one can be had: it takes a place for its files and an add-on to bring it. */
  const isOffered = computed(() => Boolean(cardOrigin) && (Boolean(ankiAddon) || decks.value.length > 0));
  return { state, known, decks, kept, isOffered };
}

/** The one place where whoever wants something of their Anki here begins: how to connect it and which decks to bring or,
 * where there is no add-on for that, how to bring a file of it. */
export function useAnkiDoor() {
  const { isOffered } = useKnownAnkiDeck();
  return {
    /** Its decks stay the same here and there. Those of a file do not. */
    isSynced: isOffered,
    path: computed(() => (isOffered.value ? '/study#anki' : '/study/import?from=anki')),
  };
}

/** The Anki decks that the reader reviews here too: how they are, and what they decide about them. */
export function useAnkiDeck() {
  const account = userStore();
  const { cardOrigin } = useRuntimeConfig().public;
  const { state, known, decks, kept: left, isOffered } = useKnownAnkiDeck();
  const failed = ref(false);
  /** Nobody knows yet whether they have any. */
  const asking = computed(() => Boolean(cardOrigin) && known.value === null && !failed.value);
  /** A change is on its way. */
  const busy = ref(false);
  /** Answers that only this device has. */
  const unsent = ref(0);
  const kept = shallowRef<DeckAnswer[]>([]);
  /** Those of a deck, and the ones on their way: all that would be lost with it. */
  const outside = ({ id, waiting }: AnkiDeckView) => waiting + kept.value.filter(({ deck }) => deck === id).length;

  let questions = 0;
  const reading = readingsOfPage();
  async function load(): Promise<void> {
    const reader = account.userId;
    // Without a place for their files there is nowhere to show its cards.
    if (!reader || !cardOrigin) return;
    const mine = ++questions;
    const isStillAsked = () => mine === questions && account.userId === reader;
    try {
      const outbox = deckOutbox(Number(reader));
      await changesDone();
      await deliverInTurn(outbox).catch(() => {});
      if (isStillAsked()) [unsent.value, kept.value] = [outbox.size, outbox.given()];
      const isLate = reading();
      const found = await ankiDeckApi.state();
      if (!isStillAsked() || isLate()) return;
      state.value = { ...found, reader };
      failed.value = false;
    } catch (error) {
      if (isStillAsked()) failed.value = true;
      handleApiError('anki-deck:load-failed', error, { toastKey: false });
    }
  }

  onMounted(load);
  watch(() => account.userId, load);
  // They were in Anki, or answering on another device.
  useComingBack(load);

  /** Looks again and again while their Anki is about to say something. */
  function lookWhile(waits: () => boolean, every = LOOK_EVERY_MS): void {
    const isSeen = () => document.visibilityState === 'visible';
    const look = useIntervalFn(() => isSeen() && load(), every, { immediate: false });
    watch(waits, (now) => (now ? look.resume() : look.pause()), { immediate: import.meta.client });
  }
  /** Follows what the cards of the decks that left Anki had of their own there. `came` is for when it changes something. */
  function lookAtKept(came: () => unknown): void {
    lookWhile(() => left.value.length > 0, LOOK_AT_FILES_MS);
    watch(
      () => left.value.length,
      (now, before) => now < before && came(),
    );
  }

  async function change(
    what: 'chosen' | 'resumed' | 'kept_left',
    act: (reader: number) => Promise<unknown>,
  ): Promise<void> {
    busy.value = true;
    try {
      await act(Number(account.userId));
      posthog.capture(`anki_deck_${what}`);
    } catch (error) {
      handleApiError(`anki-deck:not-${what}`, error);
    } finally {
      await load();
      busy.value = false;
    }
  }

  return {
    known,
    decks,
    left,
    isOffered,
    unsent,
    outside,
    failed,
    asking,
    busy,
    load,
    lookWhile,
    lookAtKept,
    leaveKept: (id: number) => change('kept_left', (reader) => ankiDeckApi.leaveKept(id, reader)),
    choose: (name: string) => change('chosen', (reader) => ankiDeckApi.choose(name, reader)),
    resume: (ids: readonly number[]) =>
      change('resumed', async (reader) => {
        for (const id of ids) await ankiDeckApi.resume(id, reader);
      }),
  };
}
