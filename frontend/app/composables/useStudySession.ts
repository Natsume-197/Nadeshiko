import type { AnkiDeckState } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { isSlipping, RATING_FAILED, type StudyRating, type StudyRules } from '@brigadasos/nadeshiko-shared/study';
import { rulesIn, settingsIn, type KanjiExercise } from '@brigadasos/nadeshiko-shared/studyApi';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { isCardTemplate } from '#shared/utils/cardTemplates';
import { useAnkiCards } from '~/composables/useAnkiCards';
import { useAnkiLooks } from '~/composables/useAnkiLooks';
import type { FirstCards } from '~/composables/useFirstCards';
import {
  type Held,
  type ReviewSource,
  type SessionRounds,
  useReviewSession,
  type Wanted,
} from '~/composables/useReviewSession';
import type { LastDone } from '~/composables/useSessionUndo';
import { type DeckCard, isDeckCard } from '~/utils/ankiDeck';
import { apiErrorStatus } from '~/utils/apiError';
import {
  leftIn,
  studyApi,
  type CardAction,
  type DeckSettings,
  type StudyAct,
  type StudyAnswer,
  type StudyCard,
  type StudyScene,
  type StudySession,
  type StudySettings,
  type StudySummary,
} from '~/utils/study';
import { earlyFor } from '~/utils/studyDecks';
import { offlineReader, serverIsBack } from '~/utils/studyDevice';
import { dealPlan, loadPlan, withKeptMedia } from '~/utils/studyOffline';
import { deliverInTurn, StudyOutbox } from '~/utils/studyQueue';

/** What the work comes to, or a failure if it takes longer than this. */
const inTime = <T>(work: Promise<T>, ms: number): Promise<T> =>
  Promise.race([work, new Promise<never>((_, fail) => setTimeout(fail, ms, new Error('Too late')))]);

/** All the cards that came: the next ones, and the ones to have beforehand. */
const allIn = ({ cards, reserve = [], soon = [] }: StudySession) => [...cards, ...reserve, ...soon];

/** The same with each of them as `change` leaves it. */
async function withEach(dealt: StudySession, change: (card: StudyCard) => Promise<StudyCard>): Promise<StudySession> {
  const all = await Promise.all(allIn(dealt).map(change));
  const [cards, reserve] = [dealt.cards.length, dealt.reserve?.length ?? 0];
  return {
    ...dealt,
    cards: all.slice(0, cards),
    reserve: all.slice(cards, cards + reserve),
    soon: all.slice(cards + reserve),
  };
}

/**
 * A session of the study area: today's words with the cards of the reader's Anki decks among them, only those of one deck
 * or of an episode, or tomorrow's. All of it belongs to `reader`, the account that opened the page: the server takes
 * nothing of theirs once someone else has signed in.
 */
export function useStudySession({
  reader,
  locale,
  ahead,
  deck,
  hasAnki = true,
  rounds,
  home,
  first,
  learned,
}: {
  reader: number;
  locale: () => 'en' | 'es';
  /** The study day they asked for tomorrow's reviews on, if they did. */
  ahead?: number;
  /** The deck to study, of all they have. */
  deck?: number;
  /** False when it is known that this deck has none of their Anki. */
  hasAnki?: boolean;
  /** The rounds of the day. The words of an episode and those of tomorrow are no part of them. */
  rounds?: SessionRounds;
  /** How the day is, with all that was done here. */
  home: () => Promise<{ summary: StudySummary; anki: AnkiDeckState | null }>;
  /** Its first cards, when they were asked for before it. */
  first?: FirstCards | null;
  /** Their vocabulary has what they learned here. */
  learned?: () => void;
}) {
  const settings = shallowRef<StudySettings | null>(null);
  const scenesTried = shallowRef<string[]>([]);
  const changingScene = ref(false);

  let spareScenes: StudyScene[] = [];
  let rules: StudyRules | null = null;
  let load = new Map<number, number>();
  /** What each deck decides for itself. */
  const own = shallowRef(new Map<number, DeckSettings>());
  /** The reader has changed them here. What comes with more cards may be from before that. */
  let isChanged = false;
  const ownOf = (card: StudyCard) => own.value.get(card.deck ?? 0) ?? {};
  /** The settings that a card goes by. */
  const settingsOf = (card: StudyCard) => settings.value && settingsIn(settings.value, ownOf(card));
  /** The deck of each card that has come. */
  const deckOf = new Map<string, number | null>();
  /** What the pictures and sounds of this device go by on this page. */
  const localUrls: string[] = [];
  const outbox = new StudyOutbox(reader);
  const { withLook } = useAnkiLooks();

  /** How the decks of their Anki are, once today is counted. */
  const ankiDeck = shallowRef<AnkiDeckState | null>(null);
  const anki = useAnkiCards({
    reader,
    isWanted: deck === undefined || hasAnki,
    only: deck,
    first: first?.anki,
    session: () => session,
    onSettings(read) {
      if (!isChanged) settings.value = read;
    },
  });

  /** The words that are studied here. */
  const words: ReviewSource<StudyCard, StudyAnswer | StudyAct, CardAction> = {
    outbox,
    owns: (card) => !isDeckCard(card),
    isOn: () => true,
    refillAt: 8,
    async ask(held, wanted) {
      const dealt = await askForCards(held, wanted);
      if (!isChanged) {
        settings.value = dealt.settings;
        own.value = new Map(dealt.decks.map((one) => [one.id, one.settings]));
      }
      for (const card of allIn(dealt)) deckOf.set(card.key, card.deck);
      rules = dealt.rules;
      load = new Map(dealt.load);
      return dealt;
    },
    contextOf: (card) => ({
      rules: rulesIn(rules as StudyRules, ownOf(card)),
      seed: card.key,
      load: (day) => load.get(day) ?? 0,
      failed: card.failed,
    }),
    answered(card, schedule, given) {
      const { deck, source } = card;
      const answer = { ...given, segment: card.scene?.segment.publicId ?? null, deck, source };
      const { timeZone, dayStartHour, failsToday } = rules as StudyRules;
      const { slipAt, slipPause } = (settingsOf(card) as StudySettings).options;
      const slipped = schedule.lapses > card.schedule.lapses && isSlipping(schedule.lapses, slipAt);
      // The server does the same with this answer, and takes it back with it.
      if (slipped && slipPause) return { answer, again: null, did: 'suspend' };
      if (schedule.state === 'review') {
        const day = studyDayOf(schedule.dueAt, timeZone, dayStartHour);
        load.set(day, (load.get(day) ?? 0) + 1);
        return { answer, again: null };
      }
      const isFailure = given.rating === RATING_FAILED;
      const failed = card.failed + (isFailure ? 1 : 0);
      if (isFailure && failsToday && failed >= failsToday) return { answer, again: null, did: 'later' };
      const slipping = slipped || (schedule.lapses === card.schedule.lapses && card.slipping && isFailure);
      return { answer, again: { ...card, schedule, slipping, failed } };
    },
  };

  const session = useReviewSession<StudyCard | DeckCard, StudySummary, CardAction>({
    name: 'study',
    sources: [words, anki.source],
    early: () => earlyFor(settings.value),
    restEvery: () => settings.value?.options.restEvery ?? 0,
    rounds: rounds && { ...rounds, isRoundDone: () => rounds.isRoundDone() && !ahead },
    async finish() {
      // Their vocabulary and their Anki hear of it, and nobody waits for that.
      void studyApi.finish(reader).then(learned, () => {});
      void anki.sayDone();
      const { summary: counted, anki: state } = await home();
      ankiDeck.value = state;
      const theirs = deck === undefined ? undefined : (counted.decks.find(({ id }) => id === deck)?.anki ?? null);
      return { summary: counted, left: [leftIn(counted, deck), anki.leftIn(state, theirs)] };
    },
    shown(card) {
      const scene = card && !isDeckCard(card) ? card.scene : null;
      scenesTried.value = scene ? [scene.segment.publicId] : [];
      spareScenes = [];
    },
  });
  const { current, history, patience } = session;
  /** The one on the table, by whose it is. */
  const card = computed(() => (current.value && !isDeckCard(current.value) ? current.value : null));
  /** The settings as the deck of the card on the table has them. */
  const cardSettings = computed(() => (card.value ? settingsOf(card.value) : settings.value));
  const ankiCard = computed(() => (current.value && isDeckCard(current.value) ? current.value : null));

  const wordOf = (of: StudyCard | DeckCard) => (isDeckCard(of) ? undefined : of.word.headword);
  const lastAction = computed(() => {
    const last = history.value.at(-1);
    return last?.did ? { action: last.did, word: wordOf(last.card) } : null;
  });

  /** The cards whose pictures and sounds are taken from this device, as they came. */
  const asTheyCame = new Map<string, StudyCard>();
  function withLocalMedia(card: StudyCard): Promise<StudyCard> {
    asTheyCame.set(card.key, card);
    return withKeptMedia(reader, card, localUrls);
  }
  /** The card for a design of the community: it draws on another site, which cannot open what this one keeps. */
  function forElsewhere(card: StudyCard): StudyCard {
    const came = asTheyCame.get(card.key);
    if (!came) return card;
    const isSameScene = came.scene?.segment.publicId === card.scene?.segment.publicId;
    const { word, wordSound } = came;
    return { ...card, word, wordSound, scene: isSameScene ? came.scene : card.scene, own: card.own && came.own };
  }

  /** The next cards: the server's or, while it is out of reach, the ones this device keeps for that. */
  async function askForCards({ here, all, apart }: Held, wanted: Wanted): Promise<StudySession> {
    const { cards: limit, reserve, soon } = wanted;
    const asked = { have: all, decks: all.map((key) => deckOf.get(key) ?? null), apart, limit, reserve, soon };
    const early = first?.words([...all, ...apart]);
    const ask = async (timeout?: number) =>
      withEach((await early) ?? (await studyApi.session(asked, locale(), reader, { ahead, deck, timeout })), withLook);
    if (offlineReader() !== reader) return ask();
    let trouble: unknown;
    try {
      const longest = patience();
      if (longest === 0) throw new Error('No connection');
      const dealt = await inTime(ask(longest), longest);
      serverIsBack();
      const decks = new Map(dealt.decks.map((one) => [one.id, one.settings]));
      const isElsewhere = (card: StudyCard) =>
        card.drawn !== undefined ||
        isCardTemplate(settingsIn(dealt.settings, decks.get(card.deck ?? 0) ?? {}).options.template);
      return await withEach(dealt, async (card) => (isElsewhere(card) ? card : withLocalMedia(card)));
    } catch (error) {
      if (apiErrorStatus(error) === 403) throw error;
      trouble = error;
    }
    // Newer cards may take the place of the kept ones right now, and then the answers they know of are forgotten.
    const given = outbox.given();
    const kept = await loadPlan();
    if (!kept) throw trouble;
    const plan =
      deck === undefined
        ? kept
        : {
            ...kept,
            cards: kept.cards.filter((card) => card.deck === deck),
            done: { [deck]: kept.done?.[deck] ?? 0 },
          };
    session.lost(trouble);
    return withEach(
      dealPlan(plan, [...given, ...outbox.given()], Date.now() + plan.clock, here, limit),
      withLocalMedia,
    );
  }

  /**
   * Puts another scene on the card, without repeating any it has shown. False when it has no other; null when there is
   * nothing to say: one is already on its way, or the reader has gone on to another card.
   */
  async function changeScene(): Promise<boolean | null> {
    const changed = card.value;
    if (!changed || changingScene.value) return null;
    const { key, schedule } = changed;
    changingScene.value = true;
    try {
      let extraParts: KanjiExercise[] | undefined;
      if (spareScenes.length === 0) {
        const seed = schedule.reps * 101 + scenesTried.value.length;
        const { scenes, parts } = await studyApi.scenes(key, scenesTried.value, seed, changed);
        if (current.value?.key !== key) return null;
        spareScenes = scenes;
        extraParts = parts;
      }
      const scene = spareScenes.shift();
      if (!scene) return false;
      scenesTried.value = [...scenesTried.value, scene.segment.publicId];
      const kanji =
        changed.kanji?.parts && extraParts?.length
          ? {
              ...changed.kanji,
              parts: [
                ...changed.kanji.parts,
                ...extraParts.filter((part) => !changed.kanji?.parts?.some((p) => p.character === part.character)),
              ],
            }
          : undefined;
      update(key, { scene, own: null, ...(kanji && { kanji }) });
      return true;
    } finally {
      changingScene.value = false;
    }
  }

  /** The card on the table as it is from now on, if it is still that one. */
  function update(key: string, change: Partial<StudyCard>): void {
    if (card.value?.key === key) current.value = { ...card.value, ...change };
  }

  /** Puts the card away: left for tomorrow, suspended, known, removed or started over. */
  function act(action: CardAction): void {
    if (!card.value) return;
    const { key, deck, source } = card.value;
    const act: StudyAct = { clientId: crypto.randomUUID(), key, reviewedAt: session.now(), action, deck, source };
    session.putAway(act, action);
  }

  async function edit(change: { meaning?: string | null; note?: string | null; pinned?: boolean; own?: boolean }) {
    if (!card.value) return;
    const { key, scene, deck, source } = card.value;
    const segment = change.pinned && scene ? { segment: scene.segment.publicId } : {};
    await studyApi.edit(key, { ...change, ...segment }, reader, { deck, source });
    // What it shows now stays until the next time.
    const { own: _own, ...shown } = change;
    update(key, shown);
  }

  /** The card shows this scene from now on. */
  async function keepScene(scene: StudyScene): Promise<void> {
    if (!card.value) return;
    const { key, deck, source } = card.value;
    await studyApi.edit(key, { segment: scene.segment.publicId, pinned: true }, reader, { deck, source });
    update(key, { scene, own: null, pinned: true });
  }

  /** The settings as the reader leaves them in the middle of it: they show at once. */
  function changeSettings(now: StudySettings): void {
    // The same ones come with each answer that is saved.
    if (JSON.stringify(now) === JSON.stringify(settings.value)) return;
    isChanged = true;
    settings.value = now;
  }
  /** The same for how the cards of a deck are. Null is as usual. */
  function changeProfile(deck: number, profile: number | null): void {
    isChanged = true;
    const { profile: _before, ...rest } = own.value.get(deck) ?? {};
    own.value = new Map(own.value).set(deck, profile === null ? rest : { ...rest, profile });
  }

  /** No help with this word until it slips again. */
  function dismissHelp(): void {
    if (card.value) update(card.value.key, { slipping: false });
  }

  function answer(rating: StudyRating): void {
    anki.tooLate.value = false;
    session.answer(rating);
  }
  function undo(): Promise<void> {
    anki.tooLate.value = false;
    const last = history.value.at(-1);
    if (last && isDeckCard(last.card)) anki.takingBack(last.clientId, last.card.key);
    return session.undo();
  }

  /** What they did last, to take it back once this is over, with all of it saved. The next session has that card. */
  function lastDone(): LastDone | null {
    const last = history.value.at(-1);
    if (!last) return null;
    const { card, clientId } = last;
    return {
      word: wordOf(card),
      async takeBack() {
        if (!isDeckCard(card)) {
          outbox.undo(clientId);
          await deliverInTurn(outbox);
          return true;
        }
        anki.tooLate.value = false;
        anki.source.outbox.undo(clientId);
        await deliverInTurn(anki.source.outbox);
        return !anki.tooLate.value;
      },
    };
  }

  function stop() {
    session.stop();
    anki.stop();
    for (const url of localUrls.splice(0)) URL.revokeObjectURL(url);
  }

  return {
    ...session,
    card,
    ankiCard,
    settings,
    cardSettings,
    /** The profile of a deck, by its id. */
    profileIn: (deck: number) => own.value.get(deck)?.profile,
    changeSettings,
    changeProfile,
    forElsewhere,
    ankiDeck,
    hasAnki: anki.isIn,
    tooLate: anki.tooLate,
    lastAction,
    changingScene,
    answer,
    undo,
    stop,
    changeScene,
    act,
    edit,
    keepScene,
    dismissHelp,
    lastDone,
  };
}
