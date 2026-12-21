import type { WordRef } from '~/utils/tokenEnrichment';
import { prefetchVisibleWords, warmSentence } from '~/utils/wordLookup';

/**
 * Asks about the words of a page's sentences before anyone opens one, so the card opens with its answer already here. A
 * touch screen has no hover to announce the tap, and the wait there is the trip to the server. The sentences on screen
 * or one screen below it decide when to ask. Words already on screen go alone, because a bigger request takes longer;
 * one for words still below takes those further down along, so a reader going down the page finds them answered and
 * most screens need no request of their own. One queue serves every sentence.
 */

interface VisibleSentence {
  refs: () => WordRef[];
  locale: () => string;
}

/** How far below the screen a sentence starts a request, and how far below it can fill one. */
const NEAR_MARGIN = '0px 0px 100% 0px';
const AHEAD_MARGIN = '0px 0px 300% 0px';
/** How long a sentence stays near the screen before its words are asked about: one scrolled past costs nothing. */
const SETTLE_MS = 300;
/** Requests a minute, under the route's own limit so playing or opening a sentence can still predict. */
const REQUESTS_PER_MINUTE = 12;
const MINUTE = 60_000;

const sentences = new Map<Element, VisibleSentence>();
/** Sentences on screen or just below it, with when each got there. */
const near = new Map<Element, number>();
/** Sentences up to three screens below, first reached first. */
const ahead = new Set<Element>();
let sent: number[] = [];
let nearObserver: IntersectionObserver | undefined;
let aheadObserver: IntersectionObserver | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;

function schedule(delay: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void run(), delay);
}

const refsOf = (elements: Iterable<Element>) =>
  [...elements].flatMap((element) => sentences.get(element)?.refs() ?? []);

function isOnScreen(element: Element): boolean {
  const { top, bottom } = element.getBoundingClientRect();
  return bottom > 0 && top < window.innerHeight;
}

/** Ask about the next words of the sentences that settled, latest reached first. */
async function ask(): ReturnType<typeof prefetchVisibleWords> {
  const now = Date.now();
  const settled = [...near]
    .filter(([, since]) => now - since >= SETTLE_MS)
    .sort((a, b) => b[1] - a[1])
    .map(([element]) => element);
  const first = settled[0] && sentences.get(settled[0]);
  if (!first) return 'done';
  // One gloss language per request; every sentence of a page shares it.
  const locale = first.locale();
  const outcome = await prefetchVisibleWords(refsOf(settled.filter(isOnScreen)), locale);
  return outcome === 'done' ? prefetchVisibleWords(refsOf(settled), locale, () => refsOf(ahead)) : outcome;
}

async function run(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const now = Date.now();
      sent = sent.filter((at) => now - at < MINUTE);
      const [oldest] = sent;
      if (oldest !== undefined && sent.length >= REQUESTS_PER_MINUTE) return schedule(oldest + MINUTE - now);

      const outcome = await ask();
      if (outcome === 'busy') return schedule(SETTLE_MS);
      if (outcome !== 'sent') return;
      sent.push(now);
    }
  } finally {
    running = false;
  }
}

function onNear(entries: IntersectionObserverEntry[]): void {
  const now = Date.now();
  let entered = false;
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting || !sentences.has(target)) {
      near.delete(target);
    } else if (!near.has(target)) {
      near.set(target, now);
      entered = true;
    }
  }
  if (entered) schedule(SETTLE_MS);
}

function onAhead(entries: IntersectionObserverEntry[]): void {
  for (const { target, isIntersecting } of entries) {
    const sentence = sentences.get(target);
    if (!isIntersecting || !sentence) {
      ahead.delete(target);
    } else if (!ahead.has(target)) {
      ahead.add(target);
      // Answers this browser kept from an earlier visit need no request.
      warmSentence(sentence.refs(), sentence.locale());
    }
  }
}

/** Predict this sentence's words whenever it is near the screen; returns how to stop. */
export function watchVisibleSentence(element: Element, sentence: VisibleSentence): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => {};
  nearObserver ??= new IntersectionObserver(onNear, { rootMargin: NEAR_MARGIN });
  aheadObserver ??= new IntersectionObserver(onAhead, { rootMargin: AHEAD_MARGIN });
  sentences.set(element, sentence);
  nearObserver.observe(element);
  aheadObserver.observe(element);
  return () => {
    nearObserver?.unobserve(element);
    aheadObserver?.unobserve(element);
    sentences.delete(element);
    near.delete(element);
    ahead.delete(element);
  };
}
