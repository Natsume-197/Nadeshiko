import { settingsIn } from '@brigadasos/nadeshiko-shared/studyApi';
import { useAnkiLooks } from '~/composables/useAnkiLooks';
import { ALL_WANTED, hasToWait, type ReviewCard } from '~/composables/useReviewSession';
import { allSounds, ankiDeckApi, deckCards, framedOf } from '~/utils/ankiDeck';
import { neededFor, type StudyDeck, type StudySession, studyApi } from '~/utils/study';
import { hasChangedSince } from '~/utils/studyChanges';
import { glossLanguageFor } from '~/utils/wordCard';

/** After a while, some may have been answered on another device. */
const FRESH_MS = 60_000;

type AnkiSession = Awaited<ReturnType<typeof ankiDeckApi.session>>;

/** Gives what was asked for beforehand, only once and to a page where no card is `here` yet. Null when there is none, or it
 * could not be had. */
type Early<Reply> = (here: readonly string[]) => Promise<Reply | null>;

/** What a session begins with, asked for before there is any. */
export interface FirstCards {
  words: Early<StudySession>;
  /** The ones of their Anki, when it has any part in the session. */
  anki?: Early<AnkiSession>;
}

function early<Reply extends { now: number }>(asked: Promise<Reply>): Early<Reply> {
  let came: Promise<{ reply: Reply; at: number } | null> | null = asked.then(
    (reply) => ({ reply, at: Date.now() }),
    () => null,
  );
  return async (here) => {
    const mine = here.length === 0 ? came : null;
    came = null;
    const one = await mine;
    // The clock of the session goes by it.
    return one && { ...one.reply, now: one.reply.now + Date.now() - one.at };
  };
}

/** The ones of the session that is about to begin, and which one that is. */
let handed: { session: string; cards: FirstCards } | null = null;

const sessionAt = (reader: string | null, address: string) => `${reader} ${address}`;

/** What the start page has for the session at this address. */
export function takeFirstCards(reader: string | null, address: string): FirstCards | null {
  const mine = handed?.session === sessionAt(reader, address) ? handed.cards : null;
  handed = null;
  return mine;
}

/**
 * Has the first cards of a session here before the reader begins it. They go by `basis`, which is all that decides what
 * there is to study: null while a part of it is on its way or when there is nothing.
 */
export function useFirstCards(basis: () => string | null) {
  const account = userStore();
  const { locale } = useI18n();
  const localePath = useLocalePath();
  const { cardOrigin } = useRuntimeConfig().public;
  const { templateOf } = useCardTemplates();
  const { withLook } = useAnkiLooks();
  const audio = useSceneAudio();

  const asked = new Map<string, FirstCards & { at: number }>();
  function recall(session: string) {
    const cards = asked.get(session);
    // Something may have been done in another tab too.
    return cards && Date.now() - cards.at < FRESH_MS && !hasChangedSince(cards.at) ? cards : undefined;
  }

  /** The card that comes first has its picture and its sounds here too. */
  async function warm(dealt: StudySession, theirs?: AnkiSession): Promise<void> {
    const first = <Card extends ReviewCard>(cards: readonly Card[], now: number) =>
      cards.find((card) => !hasToWait(card, now)) ?? null;
    const next = first(dealt.cards, dealt.now);
    const card = next && (await withLook(next));
    const inAnki = theirs ? first(deckCards(theirs, cardOrigin), theirs.now) : null;
    const others = [card, inAnki].flatMap((one) => (one && framedOf(one)) ?? []).flatMap(allSounds);
    const own = dealt.decks.find(({ id }) => id === card?.deck)?.settings ?? {};
    const { options } = settingsIn(dealt.settings, own);
    const { pictures, words } = neededFor(options);
    audio.preload(card && !card.drawn ? [card] : [], {
      pictures: pictures && templateOf(options.template) === null,
      words,
      others,
    });
  }

  /** Asks for them, unless they are here. `deck` is the only one to study. */
  function prepare(deck?: Pick<StudyDeck, 'id' | 'anki'>): void {
    const session = sessionAt(account.userId, localePath(deck ? `/study/review?deck=${deck.id}` : '/study/review'));
    if (basis() === null || recall(session)) return;
    const reader = Number(account.userId);
    const { cards: limit, reserve, soon } = ALL_WANTED;
    const nothing = { have: [], decks: [], apart: [], limit, reserve, soon };
    const words = studyApi.session(nothing, glossLanguageFor(locale.value), reader, { deck: deck?.id });
    const anki = cardOrigin && deck?.anki !== null ? ankiDeckApi.session([], deck?.id, reader) : undefined;
    const cards = { at: Date.now(), words: early(words), anki: anki && early(anki) };
    asked.set(session, cards);
    Promise.all([words, anki]).then(
      // Without these, the card only shows them a moment later.
      ([dealt, theirs]) => void warm(dealt, theirs).catch(() => {}),
      () => asked.get(session) === cards && asked.delete(session),
    );
  }

  watch(basis, (now) => {
    asked.clear();
    if (now !== null) prepare();
  });
  onBeforeRouteLeave((to) => {
    const session = sessionAt(account.userId, to.fullPath);
    const cards = recall(session);
    handed = cards ? { session, cards } : null;
  });

  return { prepare };
}
