import type { WordRef } from '~/utils/tokenEnrichment';
import { prefetchVisibleWords, warmSentence } from '~/utils/wordLookup';

/**
 * Asks about the words of the sentences on screen before anyone opens one, so the card opens with its answer already
 * here. A touch screen has no hover to announce the tap, and the wait there is the trip to the server. One observer
 * and one queue serve every sentence on the page.
 */

interface VisibleSentence {
  refs: () => WordRef[];
  locale: () => string;
}

/** How long a sentence stays on screen before its words are asked about: one scrolled past costs nothing. */
const SETTLE_MS = 300;
/** Requests a minute, under the route's own limit so playing or opening a sentence can still predict. */
const REQUESTS_PER_MINUTE = 12;
const MINUTE = 60_000;

const sentences = new Map<Element, VisibleSentence>();
/** Sentences on screen, with when each came into view. */
const onScreen = new Map<Element, number>();
let sent: number[] = [];
let observer: IntersectionObserver | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;

function schedule(delay: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void run(), delay);
}

/** Words of the sentences that settled, latest on screen first, in one gloss language (the first sentence's). */
function settledWords(): { refs: WordRef[]; locale: string } | null {
  const now = Date.now();
  const settled = [...onScreen]
    .filter(([, since]) => now - since >= SETTLE_MS)
    .sort((a, b) => b[1] - a[1])
    .flatMap(([element]) => sentences.get(element) ?? []);
  const [first] = settled;
  if (!first) return null;
  return { refs: settled.flatMap((sentence) => sentence.refs()), locale: first.locale() };
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (let words = settledWords(); words; words = settledWords()) {
      const now = Date.now();
      sent = sent.filter((at) => now - at < MINUTE);
      const [oldest] = sent;
      if (oldest !== undefined && sent.length >= REQUESTS_PER_MINUTE) return schedule(oldest + MINUTE - now);

      const outcome = await prefetchVisibleWords(words.refs, words.locale);
      if (outcome === 'busy') return schedule(SETTLE_MS);
      if (outcome !== 'sent') return;
      sent.push(now);
    }
  } finally {
    running = false;
  }
}

function onChange(entries: IntersectionObserverEntry[]): void {
  const now = Date.now();
  let entered = false;
  for (const { target, isIntersecting } of entries) {
    const sentence = sentences.get(target);
    if (!isIntersecting || !sentence) {
      onScreen.delete(target);
    } else if (!onScreen.has(target)) {
      onScreen.set(target, now);
      // Answers this browser kept from an earlier visit need no request.
      warmSentence(sentence.refs(), sentence.locale());
      entered = true;
    }
  }
  if (entered) schedule(SETTLE_MS);
}

/** Predict this sentence's words whenever it is on screen; returns how to stop. */
export function watchVisibleSentence(element: Element, sentence: VisibleSentence): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => {};
  observer ??= new IntersectionObserver(onChange);
  sentences.set(element, sentence);
  observer.observe(element);
  return () => {
    observer?.unobserve(element);
    sentences.delete(element);
    onScreen.delete(element);
  };
}
