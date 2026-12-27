import { type AnkiDeckView, MAX_DECK_CARDS } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { AnkiKeptDeck } from '@brigadasos/nadeshiko-shared/ankiKept';
import { MAX_OWN_FILES_BYTES } from '@brigadasos/nadeshiko-shared/studyImport';
import { deckDays } from '~/utils/ankiDeck';
import { formatBytes } from '~/utils/formatBytes';

/** Days left with cards that are worth saying anywhere. */
const FEW_DAYS = 2;

/** Something to say of a deck of the reader's Anki, besides its cards. */
export interface AnkiDeckNote {
  id: 'keeping' | 'alone' | 'asked' | 'paused' | 'blocked' | 'over' | 'days' | 'hold' | 'kept';
  title?: string;
  about: string[];
  /** What puts it right from here: an Anki is connected, the deck goes on, or FSRS is turned on in Anki. */
  action?: 'connect' | 'resume' | 'fsrs';
  /** They can have it stay as it is, and hear no more of it. */
  canLeave?: true;
}

/** Why a deck gives no cards, and what to do. */
const isWhy = ({ id }: AnkiDeckNote) => id !== 'days' && id !== 'hold';

/** `justLinked`: they have connected their Anki now, and it takes some seconds to be heard. */
export function useAnkiNotes(justLinked = false) {
  const { t, locale } = useI18n();
  const { formatNumber, formatPercent } = useFormat();
  const { known } = useKnownAnkiDeck();
  const shares = useKeptShares();

  /** No Anki can come for any deck nor take its answers: one that is connected says what decks it has. */
  const isAlone = computed(() => !justLinked && known.value?.names.length === 0);

  function whyOf({ status, problems, until, onHold }: AnkiDeckView): AnkiDeckNote | null {
    if (isAlone.value) {
      return { id: 'alone', title: t('ankiDeck.alone.title'), about: [t('ankiDeck.alone.about')], action: 'connect' };
    }
    if (status === 'asked') {
      return { id: 'asked', title: t('ankiDeck.asked'), about: [t('ankiDeck.askedAbout'), t('ankiDeck.askedMore')] };
    }
    if (status === 'paused') {
      return { id: 'paused', title: t('ankiDeck.paused'), about: [t('ankiDeck.idle')], action: 'resume' };
    }
    if (status === 'blocked') {
      const { blocked = 'missing' } = problems;
      const about = [t(`ankiDeck.blocked.${blocked}`, { count: formatNumber(MAX_DECK_CARDS) })];
      // While nothing goes into Anki, turning it on there would do nothing.
      const action = blocked === 'fsrs' && !onHold ? 'fsrs' : undefined;
      return { id: 'blocked', title: t('ankiDeck.blockedTitle'), about, action };
    }
    if (until === null) return { id: 'over', title: t('ankiDeck.over'), about: [t('ankiDeck.overAbout')] };
    const days = deckDays(until);
    return days > 0 && days <= FEW_DAYS ? { id: 'days', about: [t('ankiDeck.days', { count: days }, days)] } : null;
  }

  /** All there is to say of a deck. */
  function notesOf(deck: AnkiDeckView): AnkiDeckNote[] {
    // One that is being kept only here has nothing more to do with their Anki.
    if (deck.leaving) {
      const share = formatPercent(Math.floor((shares.value[deck.leaving] ?? 0) * 100) / 100);
      return [{ id: 'keeping', title: t('ankiDeck.keep.going', { share }), about: [] }];
    }
    const why = whyOf(deck);
    const hold: AnkiDeckNote = { id: 'hold', title: t('ankiDeck.hold.title'), about: [t('ankiDeck.hold.about')] };
    return [...(why ? [why] : []), ...(deck.onHold ? [hold] : [])];
  }

  /** Of one that left Anki: what its cards had of their own there, while it comes. */
  function keptNote({ files, full }: AnkiKeptDeck): AnkiDeckNote {
    const [done, total] = [files?.here ?? 0, files?.all ?? 0].map((count) => formatNumber(count));
    const title = files ? t('ankiDeck.kept.count', { done, total }) : t('ankiDeck.kept.title');
    const note = { id: 'kept', title, canLeave: true } as const;
    if (full) {
      return {
        ...note,
        about: [t('study.import.media.full', { size: formatBytes(MAX_OWN_FILES_BYTES, locale.value) })],
      };
    }
    if (isAlone.value) return { ...note, about: [t('ankiDeck.alone.title')], action: 'connect' };
    return { ...note, about: [t('ankiDeck.kept.about')] };
  }

  return { isAlone, notesOf, keptNote };
}

/** What there is to say of one deck. Nothing without one. */
export function useAnkiDeckNews(view: () => AnkiDeckView | null, justLinked = false) {
  const { isAlone, notesOf } = useAnkiNotes(justLinked);
  const notes = computed(() => {
    const deck = view();
    return deck ? notesOf(deck) : [];
  });
  return {
    isAlone,
    /** Why it gives no cards. Null when it does. */
    now: computed(() => notes.value.find(isWhy) ?? null),
    /** That nothing goes into Anki for now, and that they need do nothing about it. */
    hold: computed(() => notes.value.find(({ id }) => id === 'hold') ?? null),
  };
}

/** What holds for all their Anki, though not all its decks have to say it. */
const OF_THEIR_ANKI = new Set<AnkiDeckNote['id']>(['alone', 'hold']);
/** What speaks of one deck, though another can say the same. */
const OF_ONE_DECK = new Set<AnkiDeckNote['id']>(['keeping', 'blocked']);

/** The notes of several decks, each said once: what they share goes over them, and the rest with its deck. */
export function shareNotes(decks: ReadonlyArray<readonly AnkiDeckNote[]>): {
  shared: AnkiDeckNote[];
  own: AnkiDeckNote[][];
} {
  const textOf = (note: AnkiDeckNote) => JSON.stringify([note.id, note.title, note.about]);
  const times = new Map<string, number>();
  for (const note of decks.flat()) times.set(textOf(note), (times.get(textOf(note)) ?? 0) + 1);
  const isShared = (note: AnkiDeckNote) => {
    const count = times.get(textOf(note)) ?? 0;
    if (count < 2 || OF_ONE_DECK.has(note.id)) return false;
    return OF_THEIR_ANKI.has(note.id) || count === decks.length;
  };
  const shared = new Map(
    decks
      .flat()
      .filter(isShared)
      .map((note) => [textOf(note), note]),
  );
  return { shared: [...shared.values()], own: decks.map((notes) => notes.filter((note) => !isShared(note))) };
}
