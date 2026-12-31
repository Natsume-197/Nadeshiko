import {
  applyReview,
  type CardsLeft,
  countCards,
  kindOfCard,
  LEARN_AHEAD_MS,
  previewReviews,
  type ReviewContext,
  SESSION_BATCH_SIZE,
  type StudyRating,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { STUDY_SESSION_MAX_HELD } from '@brigadasos/nadeshiko-shared/studyApi';
import { until } from '@vueuse/core';
import { apiErrorStatus } from '~/utils/apiError';
import { reportError } from '~/utils/reportError';
import { patienceFor } from '~/utils/studyDevice';
import { deliverInTurn, type Outbox, type OutboxAnswer, pickNext, spread } from '~/utils/studyQueue';

/** How long an answer waits for company before it is sent. */
const SEND_AFTER_MS = 1_500;
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
/** The longest the reader waits for a reply the session can go on without. */
const PATIENCE_MS = 5_000;
/** Out of sight for longer than this, they may have gone on with another device. */
const AWAY_MS = 5 * 60_000;
const UNDO_LIMIT = 30;
/** New words at hand beyond the ones of today, and how few of them are left when it asks for more. */
const RESERVE = 8;
const RESERVE_LOW = 5;

type Status = 'loading' | 'card' | 'waiting' | 'rest' | 'done' | 'error';

/** Why a session stops with cards left: they have done a good stretch of it, or this round of the day, or nobody seems
 * to be there. */
export type RestReason = 'stretch' | 'round' | 'away';

export interface ReviewCard {
  key: string;
  schedule: StudySchedule;
  /** The deck it is in. */
  deck?: number | null;
  /** From the ones this device keeps, dealt without the server. */
  kept?: true;
}

/** An answer just given, as any kind of card has it. */
type Given = OutboxAnswer & { rating: StudyRating; durationMs: number };

/** Something the reader did to a card, newest last, so one button takes back whatever came last. An answer can do more
 * than give the card its date, and a card can be put away without one: `did` says what. With `isLast` it was answered and
 * done for today; for a new one put away, `freshBefore` tells whether another actually took its place, and `isOwed` that
 * the server had to give it. */
type Done<Card, Action> = { card: Card; clientId: string; did: Action | null } & (
  | { isLast: boolean }
  | { freshBefore?: number; isOwed: boolean }
);

/** What a deck that counts its answers still takes today, to words learned before: so many answers, and the reviews of it
 * that are still on the server. */
interface Room {
  free: number;
  more: number;
}

/** The next cards, and how many come after them. */
interface Dealt<Card> {
  cards: Card[];
  more: number;
  moreByKind: CardsLeft;
  /** Cards of the day that are done, wherever that was, and the new ones that come once the reviews are. */
  done?: number;
  newLater?: number;
  /** New ones beyond those of the day, and the first of `newLater`: the page has them before it needs them. */
  reserve?: Card[];
  soon?: Card[];
  now: number;
  /** The study day it is. */
  today?: number;
  /** The room of each deck that does not take all there is. */
  rooms?: Record<number, Room>;
}

/** The cards that a source has on this page. */
export interface Held {
  here: string[];
  /** Those, and the ones it does not know were answered or put aside: it must not hand out any of them. */
  all: string[];
  /** Nor these, which take no place of the day: in reserve, or put away and still to be saved. */
  apart: string[];
}
/** How many cards a source is asked for, and of the ones to have beforehand: see `Dealt`. */
export interface Wanted {
  cards: number;
  reserve: number;
  soon: number;
}

/** What a source is asked for when it has none of its cards here. */
export const ALL_WANTED: Wanted = { cards: SESSION_BATCH_SIZE, reserve: RESERVE, soon: SESSION_BATCH_SIZE };

/** Whoever deals some of the cards and takes their answers. What a kind of card has of its own. */
export interface ReviewSource<Card, Answer extends OutboxAnswer, Action = never> {
  outbox: Outbox<Answer>;
  owns(card: ReviewCard): boolean;
  /** Whether its cards are part of the session now. */
  isOn(): boolean;
  /** Cards left in hand when the next ones are asked for. */
  refillAt: number;
  ask(held: Held, wanted: Wanted): Promise<Dealt<Card>>;
  contextOf(card: Card): ReviewContext;
  /** The answer to send, and the card again if it comes back in this session. */
  answered(card: Card, schedule: StudySchedule, given: Given): { answer: Answer; again: Card | null; did?: Action };
}

/** What a session tells the rounds of the day, and asks of them. */
export interface SessionRounds {
  /** A card got its answer, or lost it: `by` is -1 then. */
  answered(card: ReviewCard, at: number, by: 1 | -1): void;
  /** The last answer was the one that a round needed. */
  isRoundDone(): boolean;
  /** The reader knows, and goes on. */
  goOn(): void;
}

/** What is common to all its cards. */
interface ReviewOptions<Card, Summary, Action> {
  /** In the reports of what goes wrong. */
  name: string;
  /** The cards of each one come in its order, spread among those of the others. */
  sources: ReadonlyArray<ReviewSource<Card, OutboxAnswer, Action>>;
  /** How long before its minutes are up a card can come, with nothing else left. */
  early?: () => number;
  /** Cards after which it stops for a rest; 0 never does. */
  restEvery?: () => number;
  /** The rounds of the day, for a session that has part in them. */
  rounds?: SessionRounds;
  /** What today came to, and how many cards each source still has. */
  finish: () => Promise<{ summary: Summary; left: readonly number[] }>;
  /** Another card is on the table, or none. */
  shown?: (card: Card | null) => void;
}

const isRelearning = ({ schedule }: ReviewCard) => schedule.state === 'relearning';
/** In its minutes. */
const isLearning = (card: ReviewCard) => card.schedule.state === 'learning' || isRelearning(card);
/** And they are not up yet: it keeps its own time instead of standing in line. */
export const hasToWait = (card: ReviewCard, now: number) => isLearning(card) && card.schedule.dueAt > now;
/** A word learned before, which takes a place of the day. */
const isReview = (card: ReviewCard) => card.schedule.state === 'review' || isRelearning(card);

/** Waits for something that never fails, up to `ms`. It goes on by itself after that. */
export const patiently = (work: Promise<unknown>, ms: number): Promise<unknown> =>
  Promise.race([work, new Promise((resolve) => setTimeout(resolve, ms))]);

/** The first of these to go well, or what went wrong with one of them. */
const anyOf = (work: ReadonlyArray<Promise<void>>): Promise<void> =>
  Promise.any(work).catch((error) => Promise.reject(error instanceof AggregateError ? error.errors[0] : error));

/**
 * A review session, whatever its cards are and wherever they come from. The next card and its date are worked out here
 * at once, with the same code the server uses; the answers travel behind, and wait on the device while there is no
 * connection.
 */
export function useReviewSession<Card extends ReviewCard, Summary, Action = never>({
  name,
  sources,
  early,
  restEvery,
  rounds,
  finish: countUp,
  shown,
}: ReviewOptions<Card, Summary, Action>) {
  const status = ref<Status>('loading');
  const current = shallowRef<Card | null>(null);
  const revealed = ref(false);
  const summary = shallowRef<Summary | null>(null);
  const history = shallowRef<Done<Card, Action>[]>([]);
  /** A card is about to come back: until then there is nothing to answer or take back. */
  const busy = ref(false);
  const unsent = ref(0);
  const offline = ref(false);
  /** The login ran out: the answers wait here until the reader signs in again. */
  const signedOut = ref(false);
  /** Someone else signed in on this browser: the answers wait here for whoever gave them. */
  const otherReader = ref(false);

  /** What each source has in the session. */
  const lines = sources.map((source) => ({
    source,
    /** In hand, in the order they come. */
    ready: [] as Card[],
    /** Still on the server for today, beyond those, and of which kind they are. */
    upcoming: 0,
    upcomingByKind: countCards([]),
    /** New ones that the server keeps until the reviews are done, and the first of them, which are here. */
    newLater: 0,
    soon: [] as Card[],
    /** New ones beyond those of today, for the places of the ones that go without an answer. */
    reserve: [] as Card[],
    /** The last time it was asked for some, there were none. */
    isDry: false,
    /** The decks of the new ones that went without an answer since it was last asked, and whose places are still empty. */
    owed: [] as Array<number | null | undefined>,
    /** Cards of the day that are done, here or before. */
    done: 0,
    /** The server has said how many of them were done before. */
    isCounted: false,
    /** How many have been on the table. */
    dealt: 0,
    /** The room that the study day `roomDay` has left in each deck. */
    rooms: new Map<number, Room>(),
    roomDay: undefined as number | undefined,
    /** Put aside without an answer: they do not come again in this session. */
    aside: new Set<string>(),
    /** It did not reply the last time, and is asked again after each answer. */
    missed: false,
    refilling: null as Promise<void> | null,
  }));
  type Line = (typeof lines)[number];
  const linesOn = () => lines.filter(({ source }) => source.isOn());
  const lineOf = (card: Card) => lines.find(({ source }) => source.owns(card)) as Line;
  const ofLine = ({ source }: Line, cards: readonly Card[]) => cards.filter((card) => source.owns(card));
  /** Answers that wait on this device. */
  const pending = () => lines.reduce((sum, { source }) => sum + source.outbox.size, 0);

  /** Cards in their learning minutes, of any source. */
  let waiting: Card[] = [];
  /** What is left of today: the card on the table, the ones in hand and those still on the server. */
  const left = shallowRef(countCards([]));

  /** Set while it is stopped, `status` being `rest`. */
  const restReason = ref<RestReason>('stretch');
  /** Answers since the last rest. */
  let stretch = 0;
  let restingSince = 0;

  /** They have had enough: only the words already begun come, the failed ones among them, and then it ends. */
  const isWrappingUp = ref(false);
  /** Those words, without the card on the table. */
  const begun = ref(0);

  let clock = 0;
  let shownAt = 0;
  let hiddenFor = 0;
  let hiddenSince = 0;
  /** Changes with whatever is on the table, so a late reply never acts on what came after it. */
  let turn = 0;
  /** The hand may hold cards answered on another device meanwhile. */
  let stale = false;
  let sending: Promise<void> | null = null;
  /** Requests with answers that went through. */
  let delivered = 0;
  let failures = 0;
  let sendTimer: ReturnType<typeof setTimeout> | undefined;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  /** Answers given here. */
  const answers = ref(0);
  /** Cards of the day that are done, here or before. */
  const allDone = ref(0);
  /** New ones that come later, in all the lines. */
  const newLater = ref(0);

  /** The server's clock: a device set to another hour must not move the reader's dates. */
  const now = () => Date.now() + clock;
  /** The card that can be answered. While more come, the one just done stays in sight. */
  const onTable = () => (status.value === 'card' ? current.value : null);

  const cardsLeft = computed(() => left.value.fresh + left.value.learning + left.value.reviews);
  /** How the day goes, in cards: one that comes back is not done yet. */
  const progress = computed(() => ({ done: allDone.value, total: allDone.value + cardsLeft.value + newLater.value }));
  const kind = computed(() => current.value && kindOfCard(current.value.schedule));
  /** Cards until it stops. */
  const toWrapUp = computed(() => begun.value + (onTable() ? 1 : 0));
  /** It makes a difference only with words begun and others besides them. */
  const canWrapUp = computed(
    () => isWrappingUp.value || (begun.value > 0 && cardsLeft.value + newLater.value > toWrapUp.value),
  );
  const canUndo = computed(() => history.value.length > 0 && !busy.value);

  /** Where each button would send the card, worked out when the answer shows. */
  const previews = computed<Record<StudyRating, StudySchedule> | null>(() => {
    const card = current.value;
    if (!card || !revealed.value) return null;
    return previewReviews(card.schedule, now(), lineOf(card).source.contextOf(card));
  });

  /** The cards on this page, last the ones that come back latest. */
  const cardsHere = (): Card[] => [
    ...[onTable() ?? []].flat(),
    ...lines.flatMap(({ ready }) => ready),
    ...[...waiting].sort((a, b) => a.schedule.dueAt - b.schedule.dueAt),
  ];
  /** The first that a source would not give yet go last. */
  function heldOf(line: Line): Held {
    const { outbox } = line.source;
    const here = ofLine(line, cardsHere()).map((card) => card.key);
    const coming = here.length - ofLine(line, waiting).length;
    const all = new Set([...line.aside, ...here.slice(0, coming), ...outbox.keys(), ...here.slice(coming)]);
    const apart = [...outbox.away(), ...line.reserve.map((card) => card.key)].filter((key) => !all.has(key));
    return { here, all: [...all], apart };
  }

  /** A card of a deck was answered, or its answer taken back. */
  function takeRoom({ rooms }: Line, card: Card, by: 1 | -1): void {
    const room = isReview(card) && rooms.get(card.deck ?? 0);
    if (room) room.free -= by;
  }
  /** The reviews that each deck still takes: a word that fails keeps a place for when it comes back. */
  function freeIn({ rooms }: Line, cards: readonly Card[]): Map<number, number> {
    const free = new Map([...rooms].map(([deck, room]) => [deck, room.free]));
    for (const { deck } of cards.filter(isRelearning)) free.set(deck ?? 0, (free.get(deck ?? 0) ?? 0) - 1);
    return free;
  }
  /** The hand of a source, without the reviews that today has no room for any more. */
  function fitting(line: Line): Card[] {
    if (line.rooms.size === 0) return line.ready;
    const free = freeIn(line, ofLine(line, [...line.ready, ...waiting]));
    return line.ready.filter(({ deck, schedule }) => {
      if (schedule.state !== 'review' || !line.rooms.has(deck ?? 0)) return true;
      const left = free.get(deck ?? 0) ?? 0;
      free.set(deck ?? 0, left - 1);
      return left > 0;
    });
  }
  /** The reviews among these and on the server that today has no room for. */
  function overIn(line: Line, cards: readonly Card[]): number {
    const free = freeIn(line, cards);
    return [...line.rooms].reduce((over, [deck, { more }]) => {
      const here = cards.filter((card) => card.deck === deck && card.schedule.state === 'review').length;
      return over + Math.max(0, here + more - Math.max(0, free.get(deck) ?? 0));
    }, 0);
  }
  /** All of them, in the order they come. */
  const hand = () => spread(lines.map((line) => ({ hand: fitting(line), dealt: line.dealt, upcoming: line.upcoming })));

  /** The ones that still come. */
  const coming = () => (isWrappingUp.value ? hand().filter(isLearning) : hand());

  const count = () => {
    const soon = now() + (early?.() ?? LEARN_AHEAD_MS);
    begun.value = [...hand(), ...waiting].filter((card) => isLearning(card) && card.schedule.dueAt <= soon).length;
    const cards = cardsHere();
    const total = { fresh: 0, learning: 0, reviews: 0 };
    for (const line of lines) {
      const own = ofLine(line, cards);
      const here = countCards(own.map((card) => card.schedule));
      total.fresh += here.fresh + line.upcomingByKind.fresh;
      total.learning += here.learning + line.upcomingByKind.learning;
      total.reviews += here.reviews + line.upcomingByKind.reviews - overIn(line, own);
    }
    left.value = total;
    newLater.value = lines.reduce((sum, line) => sum + line.newLater, 0);
    allDone.value = lines.reduce((sum, line) => sum + line.done, 0);
    unsent.value = pending();
  };

  function show(card: Card | null) {
    turn += 1;
    current.value = card;
    revealed.value = false;
    shown?.(card);
    shownAt = Date.now();
    hiddenFor = 0;
    count();
  }

  /** Once out of reach, the server gets less time to say that it is back. */
  const patience = () => Math.min(patienceFor(PATIENCE_MS), offline.value ? 1_000 : PATIENCE_MS);

  /** So many new cards more on the server, or fewer. */
  function expectNew(line: Line, by: number): void {
    line.upcoming += by;
    line.upcomingByKind = { ...line.upcomingByKind, fresh: line.upcomingByKind.fresh + by };
  }

  function take(line: Line, session: Dealt<Card>, wanted: Wanted): void {
    clock = session.now - Date.now();
    // The server does not know yet of the answers that wait. The cards of this device do.
    const { all, apart } = heldOf(line);
    const held = new Set([...all, ...apart]);
    const fresh = session.cards.filter((card) => card.kept || !held.has(card.key));
    // It may count some that it cannot give.
    const isEnd = wanted.cards > 0 && fresh.length === 0;
    for (const card of fresh) {
      if (hasToWait(card, now())) waiting.push(card);
      else line.ready.push(card);
    }
    line.missed = false;
    line.upcoming = isEnd ? 0 : session.more;
    line.upcomingByKind = isEnd ? countCards([]) : session.moreByKind;
    expectNew(line, line.owed.length);
    line.newLater = session.newLater ?? 0;
    const dealt = new Set(fresh.map((card) => card.key));
    /** These and the ones that came, without the ones that are somewhere else on the page. */
    const join = (here: Card[], came: Card[] = [], others: Card[] = []) => {
      const elsewhere = new Set([...held, ...others.map((card) => card.key)]);
      return [...here, ...came.filter(({ key }) => !elsewhere.has(key))].filter(({ key }) => !dealt.has(key));
    };
    line.soon = line.newLater > 0 ? join(line.soon, session.soon) : [];
    line.reserve = join(line.reserve, session.reserve, line.soon);
    if (wanted.reserve > 0) line.isDry = !session.reserve?.length;
    fillPlaces(line);
    // From then on they are counted here, where the answers that are still to be sent are known.
    if (!line.isCounted && session.done !== undefined) {
      line.isCounted = true;
      line.done = session.done;
    }
    // The ones here know of the answers on their way, and the ones that came, of those of other devices.
    const before = session.today === line.roomDay ? line.rooms : new Map<number, Room>();
    line.rooms = new Map(
      Object.entries(session.rooms ?? {}).map(([id, { free, more }]) => {
        const deck = Number(id);
        const mine = before.get(deck)?.free ?? free;
        return [deck, { free: Math.min(mine, free), more: isEnd ? 0 : more }];
      }),
    );
    line.roomDay = session.today;
    count();
    if (session.cards.some((card) => card.kept)) return;
    // The server is back, so the answers go out now. Until they are through, the page still says that they wait.
    if (failures > 0 && pending() > 0) void send();
    else reached();
  }

  /** So many cards, with the ones to have beforehand that are missing. */
  const wantedOf = ({ reserve, soon }: Line, cards = ALL_WANTED.cards): Wanted => ({
    cards,
    reserve: Math.max(0, ALL_WANTED.reserve - reserve.length),
    soon: soon.length > 0 ? 0 : ALL_WANTED.soon,
  });
  /** Its next cards, if they are still for it when they come. */
  async function ask(line: Line, held: Held, wanted: Wanted, isForIt = () => true): Promise<void> {
    line.owed = [];
    const [all = [], apart = []] = [held.all, held.apart].map((keys) => keys.slice(0, STUDY_SESSION_MAX_HELD));
    try {
      const session = await line.source.ask({ ...held, all, apart }, wanted);
      if (isForIt()) take(line, session, wanted);
    } catch (error) {
      line.missed = true;
      throw error;
    }
  }
  function refill(line: Line, cards?: number): Promise<void> {
    line.refilling ??= ask(line, heldOf(line), wantedOf(line, cards)).finally(() => {
      line.refilling = null;
    });
    return line.refilling;
  }

  /** With few cards left of a source, asks it for the next ones; with few in reserve and a full hand, only for those. */
  function refillSoon(): void {
    if (stale) return;
    for (const line of linesOn()) {
      const isLow = fitting(line).length < line.source.refillAt;
      const isShort = line.missed || (isLow && line.upcoming > 0);
      const isReserveLow = !line.isDry && line.reserve.length < RESERVE_LOW;
      if (!isShort && !isReserveLow) continue;
      void refill(line, isShort || isLow ? undefined : 0).catch((error) => {
        // One that fails by itself leaves the session with the cards of the others.
        if (linesOn().every(({ missed }) => missed)) lost(error);
      });
    }
  }

  /** Puts the next card on the table. With none left the session ends, once the server has been `asked` for more. To
   * finish early they want no more. */
  function advance(asked = false): void {
    clearTimeout(waitTimer);
    if (stale) return void renew();
    const more = linesOn().filter(({ upcoming }) => upcoming > 0);
    const wrapping = isWrappingUp.value;
    const next = pickNext(coming(), waiting, now(), more.length > 0 && !wrapping, early?.());
    const every = restEvery?.() ?? 0;
    if (next && !wrapping) {
      if (rounds?.isRoundDone()) return void rest('round');
      if (every > 0 && stretch >= every) return void rest('stretch');
    }
    if (next) {
      const line = lineOf(next);
      if (line.ready.includes(next)) line.dealt += 1;
      line.ready = line.ready.filter((card) => card !== next);
      waiting = waiting.filter((card) => card !== next);
      status.value = 'card';
      show(next);
      return;
    }
    if (more.length > 0 && !wrapping) {
      turn += 1;
      status.value = 'waiting';
      count();
      const mine = turn;
      void anyOf(more.map((line) => refill(line)))
        .then(() => {
          if (turn === mine) advance(asked);
        })
        .catch((error) => {
          lost(error);
          if (turn === mine) waitTimer = setTimeout(() => advance(asked), 5_000);
        });
      return;
    }
    if (!wrapping && openSoon()) return void advance(asked);
    if (asked) end();
    else void finish();
  }

  /** The reviews are done, and the new words that waited for them come: the first ones are here. */
  function openSoon(): boolean {
    const opening = linesOn().filter(({ soon }) => soon.length > 0);
    for (const line of opening) {
      line.ready.push(...line.soon);
      expectNew(line, Math.max(0, line.newLater - line.soon.length));
      line.newLater = 0;
      line.soon = [];
    }
    // The server gives the others once it knows of those reviews.
    if (opening.length > 0) void send();
    return opening.length > 0;
  }

  /** The card on the table goes back to where it was, without an answer. */
  function putBack(): void {
    const card = onTable();
    if (!card) return;
    const line = lineOf(card);
    line.ready.unshift(card);
    line.dealt -= 1;
  }

  /** Stops with cards left, until they say to go on. They may leave it there, so nothing waits to be sent. */
  function rest(reason: RestReason): void {
    show(null);
    restReason.value = reason;
    restingSince = Date.now();
    status.value = 'rest';
    if (pending() > 0) void send();
  }
  /** Nobody seems to be there: the card on the table waits for them, without an answer. */
  function waitForReader(): void {
    if (!onTable()) return;
    putBack();
    rest('away');
  }
  function goOn(): void {
    if (status.value !== 'rest') return;
    stretch = 0;
    rounds?.goOn();
    if (Date.now() - restingSince >= AWAY_MS) stale = true;
    advance();
  }

  /** After the card on the table, only the words already begun; asked again, everything as before. */
  function wrapUp(): void {
    isWrappingUp.value = !isWrappingUp.value;
  }

  /** What is on the table and in the hand is not right any more. */
  function dealAgain(): void {
    if (stopped) return;
    stale = true;
    advance();
  }

  /** Deals again after a while away, so what was answered on another device is not asked again. */
  async function renew(): Promise<void> {
    stale = false;
    show(null);
    status.value = 'waiting';
    const mine = turn;
    /** The new ones take the place of these. */
    const clear = (line: Line) => {
      if (turn !== mine) return false;
      line.ready = [];
      line.soon = [];
      line.reserve = [];
      waiting = waiting.filter((card) => !line.source.owns(card));
      line.roomDay = undefined;
      line.isCounted = false;
      return true;
    };
    async function deal(): Promise<void> {
      await send();
      await Promise.allSettled(lines.map(({ refilling }) => refilling));
      // What is not saved yet, the server would hand out as if it had not been answered.
      if (pending() > 0 || turn !== mine) return;
      const none = { here: [], all: [], apart: [] };
      const dealt = linesOn().map((line) => ask(line, none, ALL_WANTED, () => clear(line)));
      await anyOf(dealt);
      await Promise.allSettled(dealt);
    }
    await patiently(deal().catch(lost), PATIENCE_MS);
    // Without a reply it goes on with the cards it had.
    if (turn === mine) advance();
  }

  /** Nothing is left. With all of it counted, the last card stays in sight while the page changes. */
  function end(): void {
    status.value = 'done';
    count();
    if (summary.value && unsent.value === 0 && history.value.length > 0) return;
    current.value = null;
    revealed.value = false;
  }

  /** The end waits for the answers on their way and for the numbers, though not for a server that does not reply. */
  async function finish(): Promise<void> {
    turn += 1;
    const mine = turn;
    status.value = 'waiting';
    summary.value = null;
    count();
    await patiently(send(), patience());
    if (turn === mine) await patiently(sumUp(), patience());
    if (turn === mine) end();
  }

  /**
   * What today came to. The session goes on if the server still has something: new words that waited for the reviews to
   * be done, or reviews that came due meanwhile. It is asked only once, as it may count words it cannot give.
   */
  async function sumUp(): Promise<void> {
    const mine = turn;
    const before = delivered;
    try {
      const counted = await countUp();
      if (turn !== mine) return;
      // Answers that arrived meanwhile may not be in it.
      if (delivered !== before) return sumUp();
      summary.value = counted.summary;
      for (const [index, line] of lines.entries()) {
        line.upcoming = counted.left[index] ?? 0;
        if (line.upcoming > 0) continue;
        line.upcomingByKind = countCards([]);
        line.newLater = 0;
        line.soon = [];
      }
      advance(true);
    } catch (error) {
      lost(error);
      if (offline.value && apiErrorStatus(error)) reportError(`${name}:finish-failed`, error);
    }
  }

  async function start(): Promise<void> {
    stopped = false;
    status.value = 'loading';
    isWrappingUp.value = false;
    stretch = 0;
    rounds?.goOn();
    for (const line of lines) {
      line.dealt = 0;
      line.roomDay = undefined;
      line.isCounted = false;
    }
    turn += 1;
    const mine = turn;
    try {
      await patiently(send(), patience());
      const dealt = linesOn().map((line) => refill(line));
      await anyOf(dealt);
      // The order and the total are those of all of them.
      await patiently(Promise.allSettled(dealt), PATIENCE_MS);
      if (turn === mine) advance();
    } catch (error) {
      lost(error);
      if (offline.value) reportError(`${name}:start-failed`, error);
      if (turn === mine) status.value = 'error';
    }
  }

  /** Goes on once there is a connection or a login again: with what was waiting, or from the start. */
  async function resume(): Promise<void> {
    failures = 0;
    if (status.value === 'error') return start();
    // After the cards of this device, the next one comes from the server again.
    if ([...hand(), ...waiting].some((card) => card.kept)) stale = true;
    await send();
    refillSoon();
    if (status.value === 'done' && !summary.value) await sumUp();
  }

  function reveal() {
    if (onTable()) revealed.value = true;
  }

  function answer(rating: StudyRating) {
    const card = onTable();
    if (!card || !revealed.value || busy.value) return;
    const reviewedAt = now();
    const durationMs = Math.max(0, Date.now() - shownAt - hiddenFor);
    const clientId = crypto.randomUUID();
    const line = lineOf(card);
    const { source } = line;
    const schedule = applyReview(card.schedule, rating, reviewedAt, source.contextOf(card));
    const given = { clientId, key: card.key, rating, reviewedAt, durationMs };
    const { answer, again, did = null } = source.answered(card, schedule, given);
    source.outbox.add(answer);
    remember({ card, clientId, did, isLast: !again });
    answers.value += 1;
    if (!again) line.done += 1;
    stretch += 1;
    rounds?.answered(card, reviewedAt, 1);
    takeRoom(line, card, 1);
    if (again) waiting.push(again);
    sendSoon();
    refillSoon();
    advance();
  }

  /** Goes on without this card. */
  function leave(): void {
    const card = onTable();
    if (!card) return;
    lineOf(card).aside.add(card.key);
    advance();
  }

  /** Goes on without an answer to the card on the table, after what the reader `did` to it. `act` says it to the server,
   * behind, as the answers do. */
  function putAway(act: OutboxAnswer, did: Action): void {
    const card = onTable();
    if (!card || busy.value) return;
    const line = lineOf(card);
    const isNew = card.schedule.state === 'new';
    const freshBefore = isNew ? left.value.fresh : undefined;
    if (isNew) {
      line.owed.push(card.deck);
      expectNew(line, 1);
      fillPlaces(line);
    }
    line.source.outbox.add(act);
    remember({ card, clientId: act.clientId, did, freshBefore, isOwed: isNew && line.owed.length > 0 });
    sendSoon();
    advance();
    refillSoon();
  }

  /** The day still has the places of the new ones that went without an answer: another of the same deck comes last for
   * each. The ones without any here wait for the server, unless it has no more. */
  function fillPlaces(line: Line): void {
    line.owed = line.owed.filter((deck) => {
      const spare = line.reserve.find((card) => card.deck === deck);
      if (!spare && !line.isDry) return true;
      if (spare) {
        line.reserve = line.reserve.filter((card) => card !== spare);
        line.ready.push(spare);
      }
      expectNew(line, -1);
      return false;
    });
  }
  /** One of those is back: the last to come leaves its place. */
  function leavePlace(line: Line, { deck }: Card): void {
    const owed = line.owed.lastIndexOf(deck);
    const spare = line.ready.findLast((card) => card.schedule.state === 'new' && card.deck === deck);
    if (owed < 0 && spare) {
      line.ready = line.ready.filter((card) => card !== spare);
      line.reserve.unshift(spare);
      return;
    }
    line.owed = line.owed.filter((_, index) => index !== owed);
    if (line.upcomingByKind.fresh > 0) expectNew(line, -1);
  }

  const remember = (done: Done<Card, Action>) => {
    history.value = [...history.value, done].slice(-UNDO_LIMIT);
  };

  /** Takes back the last answer, or the last card put away, and shows that card again. */
  async function undo(): Promise<void> {
    if (busy.value) {
      await until(busy).toBe(false);
      return undo();
    }
    const last = history.value.at(-1);
    if (!last) return;
    history.value = history.value.filter((done) => done !== last);
    const line = lineOf(last.card);
    line.source.outbox.undo(last.clientId);
    sendSoon();
    if ('isLast' in last) {
      answers.value = Math.max(0, answers.value - 1);
      if (last.isLast) line.done = Math.max(0, line.done - 1);
      stretch = Math.max(0, stretch - 1);
      rounds?.answered(last.card, now(), -1);
      takeRoom(line, last.card, -1);
    } else if (last.isOwed && line.refilling) {
      // The one for its place may be on its way. It is counted before this one is back.
      busy.value = true;
      await Promise.allSettled([line.refilling]);
      busy.value = false;
    }
    clearTimeout(waitTimer);
    putBack();
    if (!('isLast' in last) && last.freshBefore !== undefined && left.value.fresh >= last.freshBefore) {
      leavePlace(line, last.card);
    }
    // Wherever it was by now: in its minutes, or dealt again as a new word if it had been started over.
    line.ready = line.ready.filter((card) => card.key !== last.card.key);
    waiting = waiting.filter((card) => card.key !== last.card.key);
    status.value = 'card';
    show(last.card);
  }

  /** A timer that runs is left alone: put off at every answer, it would never end for whoever answers quickly. */
  function sendSoon() {
    unsent.value = pending();
    sendTimer ??= setTimeout(
      () => {
        sendTimer = undefined;
        void send();
      },
      failures > 0 ? retryDelay() : SEND_AFTER_MS,
    );
  }
  const retryDelay = () => RETRY_MS[Math.min(failures, RETRY_MS.length) - 1] ?? 2_000;

  /** Sends everything pending, in order. Whoever asks while it does waits for the same. */
  function send(): Promise<void> {
    sending ??= (async () => {
      clearTimeout(sendTimer);
      sendTimer = undefined;
      const before = delivered;
      try {
        const sent = lines.map(({ source }) =>
          deliverInTurn(source.outbox, (results) => {
            delivered += 1;
            for (const saved of results) {
              const card = waiting.find((item) => item.key === saved.key);
              if (card && saved.schedule && saved.schedule.reps === card.schedule.reps) card.schedule = saved.schedule;
            }
          }),
        );
        // What one server does not take now does not hold back the answers to the cards of another.
        await Promise.allSettled(sent);
        await Promise.all(sent);
        reached();
      } catch (error) {
        failures += 1;
        lost(error);
        if (offline.value && apiErrorStatus(error) && failures === 1) reportError(`${name}:send-failed`, error);
      }
      sending = null;
      unsent.value = pending();
      if (pending() > 0 && !stopped) sendSoon();
      // The end was already on the screen, without these.
      if (delivered !== before && status.value === 'done' && !stopped) void sumUp();
    })();
    return sending;
  }

  /** Says why the server is out of reach: no login left, someone else's, or no connection. */
  function lost(error: unknown): void {
    signedOut.value = apiErrorStatus(error) === 401;
    otherReader.value = apiErrorStatus(error) === 403;
    offline.value = !signedOut.value;
  }
  function reached(): void {
    failures = 0;
    signedOut.value = false;
    otherReader.value = false;
    offline.value = false;
  }

  /** The ones that come next, and after them the ones that are here beforehand. */
  const nextCards = (count: number) =>
    [
      ...(onTable() ? waiting : []),
      ...coming(),
      ...(isWrappingUp.value ? [] : linesOn().flatMap(({ reserve, soon }) => [...reserve, ...soon])),
    ].slice(0, count);

  function onVisibility() {
    if (document.visibilityState === 'hidden') {
      hiddenSince = Date.now();
      // Last chance on a phone: the tab may never come back.
      if (pending() > 0) void send();
    } else if (hiddenSince) {
      const away = Date.now() - hiddenSince;
      hiddenFor += away;
      hiddenSince = 0;
      if (away < AWAY_MS) return;
      stale = true;
      // With the answer on the screen, that card is answered first.
      if (!onTable() || revealed.value) return;
      putBack();
      advance();
    }
  }

  function stop() {
    stopped = true;
    turn += 1;
    clearTimeout(sendTimer);
    sendTimer = undefined;
    clearTimeout(waitTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', resume);
    if (pending() > 0) void send();
  }

  if (import.meta.client) {
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', resume);
  }

  return {
    status,
    current,
    revealed,
    previews,
    summary,
    history,
    answers,
    progress,
    left,
    kind,
    canUndo,
    unsent,
    offline,
    signedOut,
    otherReader,
    busy,
    restReason,
    now,
    start,
    resume,
    stop,
    reveal,
    answer,
    leave,
    putAway,
    undo,
    waitForReader,
    goOn,
    isWrappingUp,
    canWrapUp,
    toWrapUp,
    wrapUp,
    nextCards,
    patience,
    dealAgain,
    send,
    lost,
  };
}

/** A session as the page around its cards sees it. */
export type ReviewSession = Pick<
  ReturnType<typeof useReviewSession>,
  | 'status'
  | 'current'
  | 'progress'
  | 'left'
  | 'kind'
  | 'canUndo'
  | 'revealed'
  | 'previews'
  | 'busy'
  | 'now'
  | 'unsent'
  | 'offline'
  | 'signedOut'
  | 'otherReader'
  | 'restReason'
  | 'goOn'
  | 'isWrappingUp'
  | 'canWrapUp'
  | 'toWrapUp'
  | 'wrapUp'
  | 'start'
  | 'resume'
  | 'stop'
>;
