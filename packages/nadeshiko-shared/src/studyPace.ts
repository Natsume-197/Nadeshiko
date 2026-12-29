import { applyReview, newSchedule, recallOf, type StudyRating, type StudyRules, type StudySchedule } from './study';
import { studyDayOf, DAY_MS } from './studyDay';

/** Seconds per answer, and the share of reviews that are failed. */
export interface StudyPace {
  review: number;
  learning: number;
  fresh: number;
  failed: number;
}

/** Of a reader without a history. */
export const USUAL_PACE: StudyPace = { review: 9, learning: 7, fresh: 20, failed: 0.12 };
/** Learning answers a new word needs before it gets days, on average. */
const REPEATS_PER_NEW = 1.3;

/** Minutes for these reviews and new words, at the reader's own pace. */
export function estimateMinutes(pace: StudyPace, due: number, fresh: number): number {
  if (due + fresh === 0) return 0;
  const seconds =
    due * (pace.review + pace.failed * pace.learning) + fresh * (pace.fresh + REPEATS_PER_NEW * pace.learning);
  return Math.max(1, Math.round(seconds / 60));
}

/** Far enough for the reviews of a new amount to have arrived. */
export const PACE_DAYS = 90;
/** Words played through: enough for the forgotten ones to even out. */
const PLAYED = 40;
/** New words of each day while a deck with a limit is played. Each one stands for several. */
const PLAYED_A_DAY = 4;
/** When the first ones are answered: noon, far from where a study day begins. */
const START = 1_000.5 * DAY_MS;

/** A word that is played, with the days of its last answer and of its next review. */
interface PlayedWord {
  seed: string;
  card: StudySchedule;
  seen: number;
  due: number;
}

/** Answers as a reader would, always at the same hour: half of the new words are not known at first sight, and of the ones
 * that come back as many are forgotten as their memory says. */
function playerOf(rules: StudyRules) {
  const { timeZone, dayStartHour } = rules;
  const first = studyDayOf(START, timeZone, dayStartHour);
  const dayOf = (at: number) => studyDayOf(at, timeZone, dayStartHour) - first;
  const answers = { reviews: 0, failed: 0 };
  /** From the middle, or the first one that is forgotten would come late. */
  let forgotten = 0.5;

  function answer(word: PlayedWord, rating: StudyRating, day: number): PlayedWord {
    const context = { rules, seed: word.seed };
    word.card = applyReview(word.card, rating, START + day * DAY_MS, context);
    // It is asked again until it gets days.
    while (word.card.state !== 'review') word.card = applyReview(word.card, 3, word.card.dueAt, context);
    word.seen = dayOf(word.card.lastReviewAt ?? START);
    word.due = dayOf(word.card.dueAt);
    return word;
  }
  /** Before the reviews of that day. */
  const recall = ({ card, seen }: PlayedWord, day: number) => recallOf(card, Math.max(0, day - seen), rules) ?? 0;

  return {
    answers,
    recall,
    begin: (n: number, day: number) =>
      answer({ seed: `word ${n}`, card: newSchedule(), seen: day, due: day }, n % 2 === 0 ? 1 : 3, day),
    review(word: PlayedWord, day: number): void {
      forgotten += 1 - recall(word, day);
      const failed = forgotten >= 1;
      if (failed) forgotten -= 1;
      answers.reviews += 1;
      answers.failed += failed ? 1 : 0;
      answer(word, failed ? 1 : 3, day);
    },
  };
}

/** How the words of a deck go. */
interface Play {
  /** That one word brings in its first days, or a day has for each new word: it is the same. */
  reviews: number;
  /** Shares, 0 to 1: of the reviews, the failed ones, and of the words begun, the ones known. */
  failed: number;
  recall: number;
}

/** With room for every review: each word goes through all the days by itself. */
function playFreely(rules: StudyRules): Play {
  const { answers, begin, review, recall } = playerOf(rules);
  let known = 0;
  for (let n = 0; n < PLAYED; n++) {
    const word = begin(n, 0);
    for (let day = 1; day <= PACE_DAYS; day++) {
      known += recall(word, day);
      if (word.due <= day && day < PACE_DAYS) review(word, day);
    }
  }
  const { reviews, failed } = answers;
  return { reviews: reviews / PLAYED, failed: failed / (reviews || 1), recall: known / (PLAYED * PACE_DAYS) };
}

/** With room for so many reviews a day for each new word: the rest wait, and the ones that waited longest go first. */
function playWithin(room: number, rules: StudyRules): Play {
  const { answers, begin, review, recall } = playerOf(rules);
  const words: PlayedWord[] = [];
  /** Until a day begins. The part that is not a whole review goes to the next one. */
  const roomUntil = (day: number) => Math.floor(day * room * PLAYED_A_DAY);
  for (let day = 0; day < PACE_DAYS; day++) {
    const waiting = words.filter(({ due }) => due <= day).sort((a, b) => a.due - b.due);
    for (const word of waiting.slice(0, roomUntil(day + 1) - roomUntil(day))) review(word, day);
    for (let i = 0; i < PLAYED_A_DAY; i++) words.push(begin(words.length, day));
  }
  const known = words.reduce((sum, word) => sum + recall(word, PACE_DAYS), 0);
  return { reviews: room, failed: answers.failed / (answers.reviews || 1), recall: known / words.length };
}

/** The ones played already, for decks that go the same and a control that comes back to where it was. */
const plays = new Map<string, Play>();
const MAX_PLAYS = 500;

function playOf(rules: StudyRules, room = Number.POSITIVE_INFINITY): Play {
  const key = JSON.stringify([rules, room]);
  let play = plays.get(key);
  if (!play) {
    play = Number.isFinite(room) ? playWithin(room, rules) : playFreely(rules);
    if (plays.size >= MAX_PLAYS) plays.clear();
    plays.set(key, play);
  }
  return play;
}

/** What a deck brings to a day. */
export interface DeckAhead {
  newPerDay: number;
  /** The most reviews it takes in a day; 0 is all of them. */
  maxReviews: number;
  rules: StudyRules;
}

/** What a day comes to once so many new words a day have brought their reviews. */
export interface DayAhead {
  reviews: number;
  minutes: number;
  /** Share (0 to 1) of the words begun until then that the reader would know. */
  recall: number;
  /** Not all the reviews fit in the most that a deck takes, and some words wait. */
  isFull: boolean;
}

/** The reviews of each deck that brings new words, up to its own limit. */
const reviewsOf = (decks: readonly DeckAhead[]) =>
  decks
    .filter(({ newPerDay }) => newPerDay > 0)
    .map((deck) => {
      const reviews = deck.newPerDay * playOf(deck.rules).reviews;
      const isFull = deck.maxReviews > 0 && reviews > deck.maxReviews;
      return { ...deck, isFull, reviews: isFull ? deck.maxReviews : reviews };
    });

/** Only the reviews of that day, which take less to work out. */
export const reviewsAhead = (decks: readonly DeckAhead[]): number =>
  Math.round(reviewsOf(decks).reduce((sum, { reviews }) => sum + reviews, 0));

/** That day, with all the decks. */
export function dayAhead(decks: readonly DeckAhead[], pace: StudyPace = USUAL_PACE): DayAhead {
  const total = { fresh: 0, reviews: 0, failed: 0, known: 0 };
  let isFull = false;
  for (const { newPerDay, maxReviews, rules, ...deck } of reviewsOf(decks)) {
    const { failed, recall } = playOf(rules, deck.isFull ? maxReviews / newPerDay : undefined);
    total.fresh += newPerDay;
    total.reviews += deck.reviews;
    total.failed += deck.reviews * failed;
    total.known += newPerDay * recall;
    isFull ||= deck.isFull;
  }
  return {
    reviews: Math.round(total.reviews),
    // The words forgotten are asked again, and how many there are is up to the retention.
    minutes: estimateMinutes({ ...pace, failed: total.failed / (total.reviews || 1) }, total.reviews, total.fresh),
    recall: total.known / (total.fresh || 1),
    isFull,
  };
}
