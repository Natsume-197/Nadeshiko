import { fetchKanji } from '~/utils/kanjiLookup';
import { fetchWord, mayPredict } from '~/utils/wordLookup';

/** How long a mouse rests on a link before it is asked about; the same wait as a word in a sentence. */
const HOVER_MS = 65;
/** Long enough for a touch that turns into a scroll to be cancelled first. */
const TOUCH_MS = 35;
/** How long a card stays open before its kanji are asked about on a touch screen. */
const SETTLE_MS = 400;
/** Kanji asked about for one card: enough for nearly every word. */
const KANJI_PER_CARD = 3;

/**
 * Fetch what a link inside the word card opens while the reader is still reaching for it. A kanji link carries
 * `data-warm-kanji`; a word link `data-warm-word`, with `data-warm-surface` when it is written another way and
 * `data-warm-reading`. The answers land in the caches the card reads when the link is clicked. `cardKanji` is the kanji
 * of the word the open card shows, empty while there is none.
 */
export function useCardLinkWarmup(locale: () => 'en' | 'es', cardKanji: () => readonly string[]) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel(): void {
    clearTimeout(timer);
    timer = undefined;
  }

  function warmLink(event: PointerEvent): void {
    // A finger's `pointerover` comes with its `pointerdown`, which is the one that counts.
    if (event.type === 'pointerover' && event.pointerType !== 'mouse') return;
    const link = (event.target as Element | null)?.closest<HTMLElement>('[data-warm-kanji], [data-warm-word]');
    cancel();
    if (!link) return;
    const { warmKanji, warmWord, warmSurface, warmReading } = link.dataset;
    const wait = event.type === 'pointerover' ? HOVER_MS : event.pointerType === 'mouse' ? 0 : TOUCH_MS;
    timer = setTimeout(() => {
      if (warmKanji) void fetchKanji(warmKanji, locale());
      else if (warmWord) {
        // The location `useCardTrail.showPart` opens for the same link: another key would warm another answer.
        const location = { lemma: warmWord, surface: warmSurface ?? warmWord, reading: warmReading ?? '', pos: '' };
        void fetchWord(location, locale());
      }
    }, wait);
  }

  // A finger gives no warning before it taps, so there the open word's own kanji are asked about while it is read.
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  watch(cardKanji, (characters) => {
    clearTimeout(cardTimer);
    if (!characters.length || !window.matchMedia?.('(hover: none)').matches) return;
    cardTimer = setTimeout(async () => {
      for (const character of characters.slice(0, KANJI_PER_CARD)) {
        if (!mayPredict() || cardKanji() !== characters) return;
        await fetchKanji(character, locale());
      }
    }, SETTLE_MS);
  });

  onBeforeUnmount(() => {
    cancel();
    clearTimeout(cardTimer);
  });

  return { warmLink, cancelWarmLink: cancel };
}
