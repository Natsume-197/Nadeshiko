import { spokenWord } from './spokenWords';

/**
 * In which order the words of some sentences open the most of them. Everything here works over flat arrays, where a word
 * is its place among the words to study: the longest title of the catalogue (45,000 sentences) takes about 10 ms, and the
 * other readers wait meanwhile.
 */

/** Sentences as the words to study that each one has, once each. The ones without any are left out. */
export interface Sentences {
  /** The words to study. */
  ids: ArrayLike<number>;
  /** Sentence `i` has the words `places[offsets[i]..offsets[i + 1]]`, each as its place in `ids`. */
  offsets: Uint32Array;
  places: Uint32Array;
  /** Only these sentences, for an episode of a title. */
  from: number;
  to: number;
}

export interface Unlocking {
  /** Sentences with a word to study in them. */
  total: number;
  /** The ones the reader understands now. */
  understood: number;
  /** Every word they miss, the one to learn first at the front: the one that opens the most, or as it was asked. */
  words: Int32Array;
  /** Sentences understood after each of them. */
  after: Int32Array;
}

/** Puts together sentences given as word ids, with only the words among `study`. */
export function sentencePacker(study: ArrayLike<number>): (sentences: Iterable<ArrayLike<number>>) => Sentences {
  const placeOf = new Map(Array.from(study, (id, place) => [id, place]));
  return (sentences) => {
    const offsets = [0];
    const places: number[] = [];
    for (const sentence of sentences) {
      const start = places.length;
      for (let i = 0; i < sentence.length; i++) {
        const place = placeOf.get(spokenWord(sentence[i] ?? 0));
        if (place !== undefined && places.indexOf(place, start) === -1) places.push(place);
      }
      if (places.length > start) offsets.push(places.length);
    }
    return {
      ids: study,
      offsets: Uint32Array.from(offsets),
      places: Uint32Array.from(places),
      from: 0,
      to: offsets.length - 1,
    };
  };
}

const TO_LEARN = 0;
const UNDERSTOOD = 1;
/** Nobody will learn it: the sentences that have it stay closed. */
const LEFT_OUT = 2;

interface Closed {
  total: number;
  understood: number;
  /** For each sentence, from `from`: how many words it still needs. 0 when it is open, or never will be. */
  needs: Uint32Array;
  /** All the words that it needs, mixed by XOR: with one left, it is that one. */
  needed: Uint32Array;
  /** For each word: how many of those sentences need it. */
  uses: Uint32Array;
  states: Uint8Array;
}

function closedSentences(
  { ids, offsets, places, from, to }: Sentences,
  understood: ReadonlySet<number>,
  only: ReadonlySet<number> | undefined,
): Closed {
  const states = new Uint8Array(ids.length);
  for (let place = 0; place < ids.length; place++) {
    const id = ids[place] ?? 0;
    if (understood.has(id)) states[place] = UNDERSTOOD;
    else if (only && !only.has(id)) states[place] = LEFT_OUT;
  }
  const count = to - from;
  const closed: Closed = {
    total: count,
    understood: 0,
    needs: new Uint32Array(count),
    needed: new Uint32Array(count),
    uses: new Uint32Array(ids.length),
    states,
  };
  for (let s = 0; s < count; s++) {
    const [start, end] = [offsets[from + s] ?? 0, offsets[from + s + 1] ?? 0];
    let needs = 0;
    let mixed = 0;
    let isLost = false;
    for (let i = start; i < end && !isLost; i++) {
      const place = places[i] ?? 0;
      if (states[place] === LEFT_OUT) isLost = true;
      else if (states[place] === TO_LEARN) {
        needs++;
        mixed ^= place;
      }
    }
    if (isLost) continue;
    if (needs === 0) closed.understood++;
    closed.needs[s] = needs;
    closed.needed[s] = mixed;
    if (needs > 0) {
      for (let i = start; i < end; i++) {
        const place = places[i] ?? 0;
        if (states[place] === TO_LEARN) closed.uses[place] = (closed.uses[place] ?? 0) + 1;
      }
    }
  }
  return closed;
}

/** Each time the word that opens the most sentences; between equals the one that more of them need, then the lowest id.
 * With `only`, no other word will be learned. It is the order of `computeEpisodeImpact`, without the rest it works out. */
export function mostOpeningOrder(
  sentences: Sentences,
  understood: ReadonlySet<number>,
  only?: ReadonlySet<number>,
): Unlocking {
  const { ids, offsets, places, from } = sentences;
  const { total, understood: open, needs, needed, uses, states } = closedSentences(sentences, understood, only);
  const wanted = Array.from(uses.keys()).filter((place) => (uses[place] ?? 0) > 0);
  // First the ones that more sentences need: the lowest place in this row wins between equals.
  wanted.sort((a, b) => (uses[b] ?? 0) - (uses[a] ?? 0) || (ids[a] ?? 0) - (ids[b] ?? 0));
  const size = wanted.length;
  const words = new Int32Array(size);
  const after = new Int32Array(size);
  if (size === 0) return { total, understood: open, words, after };
  const rowOf = new Uint32Array(ids.length);
  for (const [row, place] of wanted.entries()) rowOf[place] = row;

  // The sentences that need each word, one word after another.
  const starts = new Uint32Array(size + 1);
  for (const [row, place] of wanted.entries()) starts[row + 1] = (starts[row] ?? 0) + (uses[place] ?? 0);
  const filled = starts.slice(0, size);
  const users = new Uint32Array(starts[size] ?? 0);
  const opens = new Int32Array(size);
  for (let s = 0; s < needs.length; s++) {
    if (!needs[s]) continue;
    for (let i = offsets[from + s] ?? 0; i < (offsets[from + s + 1] ?? 0); i++) {
      const place = places[i] ?? 0;
      if (states[place] !== TO_LEARN) continue;
      const row = rowOf[place] ?? 0;
      users[filled[row] ?? 0] = s;
      filled[row] = (filled[row] ?? 0) + 1;
    }
    if (needs[s] === 1) {
      const row = rowOf[needed[s] ?? 0] ?? 0;
      opens[row] = (opens[row] ?? 0) + 1;
    }
  }

  // Each node has the row that wins of the two under it, so a change only goes up to the root.
  const winners = new Uint32Array(2 * size);
  const settle = (node: number): void => {
    const [left, right] = [winners[2 * node] ?? 0, winners[2 * node + 1] ?? 0];
    const more = (opens[left] ?? 0) - (opens[right] ?? 0);
    winners[node] = more === 0 ? Math.min(left, right) : more > 0 ? left : right;
  };
  for (let row = 0; row < size; row++) winners[size + row] = row;
  for (let node = size - 1; node > 0; node--) settle(node);
  const change = (row: number, value: number): void => {
    opens[row] = value;
    for (let node = (size + row) >> 1; node > 0; node >>= 1) settle(node);
  };

  let now = open;
  for (let step = 0; step < size; step++) {
    const row = winners[1] ?? 0;
    const place = wanted[row] ?? 0;
    change(row, -1);
    for (let i = starts[row] ?? 0; i < (starts[row + 1] ?? 0); i++) {
      const s = users[i] ?? 0;
      needed[s] = (needed[s] ?? 0) ^ place;
      const left = (needs[s] ?? 0) - 1;
      needs[s] = left;
      if (left === 0) now++;
      else if (left === 1) {
        const last = rowOf[needed[s] ?? 0] ?? 0;
        change(last, (opens[last] ?? 0) + 1);
      }
    }
    words[step] = ids[place] ?? 0;
    after[step] = now;
  }
  return { total, understood: open, words, after };
}

/** What each of these words opens when they are learned one after another. */
export function inThisOrder(
  sentences: Sentences,
  understood: ReadonlySet<number>,
  order: readonly number[],
  only?: ReadonlySet<number>,
): Unlocking {
  const { ids, offsets, places, from } = sentences;
  const { total, understood: open, needs } = closedSentences(sentences, understood, only);
  const words = Int32Array.from(order.filter((id) => !understood.has(id)));
  const turnOf = new Map(Array.from(words, (id, turn) => [id, turn]));
  const turns = Uint32Array.from(ids, (id) => turnOf.get(id) ?? words.length);
  const after = new Int32Array(words.length);
  for (let s = 0; s < needs.length; s++) {
    if (!needs[s]) continue;
    // It opens with the last of its words.
    let last = 0;
    for (let i = offsets[from + s] ?? 0; i < (offsets[from + s + 1] ?? 0); i++) {
      const place = places[i] ?? 0;
      if (!understood.has(ids[place] ?? 0)) last = Math.max(last, turns[place] ?? 0);
    }
    if (last < words.length) after[last] = (after[last] ?? 0) + 1;
  }
  let now = open;
  for (const [turn, count] of after.entries()) {
    now += count;
    after[turn] = now;
  }
  return { total, understood: open, words, after };
}

/** How many words it takes to understand this share of the sentences. */
export function wordsForShare({ total, understood, after }: Unlocking, share: number): number {
  const goal = (share * total) / 100;
  if (understood >= goal) return 0;
  const step = after.findIndex((count) => count >= goal);
  return step === -1 ? after.length : step + 1;
}

/** The share of sentences understood after `words` more, rounded down: 80 means it is there. */
export function shareAfter({ total, understood, after }: Unlocking, words = 0): number {
  if (total === 0) return 100;
  const count = words === 0 ? understood : (after[Math.min(words, after.length) - 1] ?? understood);
  return Math.floor((100 * count) / total);
}
