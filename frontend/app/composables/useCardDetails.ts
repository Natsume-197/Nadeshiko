import { useAnkiLooks } from '~/composables/useAnkiLooks';
import { fetchKanji } from '~/utils/kanjiLookup';
import { lruRecall, lruRemember } from '~/utils/lruMap';
import { shownScene, type StudyCard } from '~/utils/study';
import { type AnkiCardDetail, type CardDetail, isInAnki, studyCardsApi } from '~/utils/studyCards';
import { hasChangedSince } from '~/utils/studyChanges';
import { glossLanguageFor, kanjiIn } from '~/utils/wordCard';

/** For this long a card is as it was read. After that, it may have been answered on another device. */
const FRESH_MS = 60_000;
/** Some more than a page of the list. */
const MAX_KEPT = 80;

/** All that the window of a card shows: of one of here, or of one of their Anki. */
export interface CardInWindow {
  detail: CardDetail | null;
  theirs: AnkiCardDetail | null;
}

/** One that was read, or that is on its way. */
interface Kept {
  at: number;
  card: Promise<CardInWindow>;
  here: CardInWindow | null;
}

/** What our design asks for by itself when it shows a card: then it is here, or on its way. */
function warmFace(card: StudyCard, language: 'en' | 'es') {
  const picture = shownScene(card)?.picture;
  if (picture) new Image().src = picture;
  if (!card.kanji) for (const character of kanjiIn(card.word.headword)) void fetchKanji(character, language);
}

/** The cards as their window shows them. What is read stays until something changes, so a window that opens with a card
 * that was read beforehand has all of it at once. */
export function useCardDetails(changes: Ref<number>) {
  const { locale } = useI18n();
  const user = userStore();
  const { withLook } = useAnkiLooks();
  const kept = new Map<string, Kept>();
  watch(changes, () => kept.clear(), { flush: 'sync' });

  async function ask(key: string, next: boolean): Promise<CardInWindow> {
    const language = glossLanguageFor(locale.value);
    if (isInAnki(key)) return { detail: null, theirs: await studyCardsApi.inAnki(key, language) };
    const found = await studyCardsApi.detail(key, language, next);
    const card = await withLook(found.card);
    if (!card.drawn) warmFace(card, language);
    return { detail: { ...found, card }, theirs: null };
  }

  const idOf = (key: string, next: boolean) => [user.userId, locale.value, next, key].join(' ');
  function recall(id: string) {
    const before = lruRecall(kept, id);
    return before && Date.now() - before.at < FRESH_MS && !hasChangedSince(before.at) ? before : undefined;
  }
  /** `next` is for a word that has no card yet: the one it will have. What fails is asked for again the next time. */
  function read(key: string, next = false): Promise<CardInWindow> {
    const id = idOf(key, next);
    const before = recall(id);
    if (before) return before.card;
    const one: Kept = { at: Date.now(), card: ask(key, next), here: null };
    lruRemember(kept, id, one, MAX_KEPT);
    one.card.then(
      (card) => {
        one.here = card;
      },
      () => kept.delete(id),
    );
    return one.card;
  }
  /** One that is here already. */
  const peek = (key: string, next = false) => recall(idOf(key, next))?.here ?? null;
  /** The reader is about to open it. */
  const warm = (key: string, next = false) => void read(key, next);

  return { read, peek, warm };
}

export type CardDetails = ReturnType<typeof useCardDetails>;
