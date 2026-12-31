import { randomUUID } from 'node:crypto';
import { recallAfter, usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import {
  applyReview,
  countsEachAnswer,
  givenInterval,
  isSlipping,
  newSchedule,
  parseStudyCardKey,
  replayReview,
  type StudyRating,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { type DeckSettings, rulesIn, settingsIn, STUDY_ORDERS } from '@brigadasos/nadeshiko-shared/studyApi';
import { studyDayOf, studyDayStart, studyWeekday } from '@brigadasos/nadeshiko-shared/studyDay';
import { describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../../fixtures/core';
import { setClock, startClock } from '../../helpers/clock';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { DAY, MINUTE, seedDeck } from '../../helpers/studyFixtures';
import { dice, manyWords, storeWords } from './import/files';

/**
 * Whether all of it is right together. A reader studies for weeks, each one with other settings: on a page, and on a
 * device that was away and tells later. They take answers back, start cards over, pause, delete and move them, and change
 * their settings and their clock. After each thing, what is stored of a card has to be what its answers say, and the
 * page, the start page and the queue have to say the same of the day.
 *
 * Each number is another reader, who always does the same. After changing how the study works, play some more:
 *
 *   LIVES=100-140 LIFE_DAYS=40 npx vitest run tests/services/study/months.test.ts
 */
const [FIRST = 1, LAST = FIRST] = (process.env.LIVES ?? '1-3').split('-').map(Number);
const DAYS = Number(process.env.LIFE_DAYS ?? 16);

const { said } = vi.hoisted(() => ({ said: { words: [] as number[] } }));
// What the cards show is no part of this, and takes most of the time.
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes: async () => new Map(),
}));
vi.mock('@app/services/dictionary/identify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/dictionary/identify')>()),
  loadWordsById: async (_db: unknown, ids: number[]) => ids.map((id) => ({ id })),
  describeWords: async (_db: unknown, words: Array<{ id: number }>) =>
    words.map(({ id }) => ({ id: `jmdict:${id}`, sourceId: `${id}`, headword: `${id}` })),
}));
vi.mock('@app/services/dictionary/pitchAudio/audioUrl', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/dictionary/pitchAudio/audioUrl')>()),
  withPitchAudio: async (_db: unknown, _url: string, words: unknown) => words,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: {
    search: async () => ({
      aggregations: { words: { buckets: said.words.map((key, i) => ({ key, doc_count: 9_000 - i })) } },
    }),
  },
}));

import { actOnCards, changeDeck } from '@app/services/study/actions';
import {
  addCards,
  CARD_COLUMNS,
  keyOfRow,
  scheduleOfRow,
  stateCode,
  type StudyCardRow,
} from '@app/services/study/cards';
import { moveDates, previewMovedDates, undoMovedDates } from '@app/services/study/reschedule';
import { type IncomingReview, loadRules, saveReviews, undoReview, undoReviews } from '@app/services/study/reviews';
import { nextStudyCards, type StudySessionCard } from '@app/services/study/session';
import { loadStudySettings, sessionFrame, type StudyOptions, updateStudySettings } from '@app/services/study/settings';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { studySummary } from '@app/services/study/summary';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();

const START = Date.parse('2027-03-01T00:00:00Z');
const WORDS = manyWords(1_200);
/** Of them, the ones that the lists of two decks have. The rest are saved by hand, a few at a time. */
const LISTED = 700;

const STEPS = [[10], [], [1, 10], [5, 60, 600], [1440], [0.5, 15, 720], [30, 1440]];
const EVERY_DAY = [1, 1, 1, 1, 1, 1, 1];

/** How far two numbers can be for having been worked out in another order. */
const near = (one: number | null | undefined, other: number | null | undefined) =>
  one === other || Math.abs((one ?? 0) - (other ?? 0)) < 1e-6 * (other ?? 1);
const isSameMemory = (one: StudySchedule, other: StudySchedule) =>
  near(one.stability, other.stability) &&
  near(one.difficulty, other.difficulty) &&
  near(one.traces?.slow, other.traces?.slow) &&
  near(one.traces?.fast, other.traces?.fast);
const isSameCard = (one: StudySchedule, other: StudySchedule) =>
  one.state === other.state &&
  one.reps === other.reps &&
  one.lapses === other.lapses &&
  one.intervalDays === other.intervalDays &&
  one.lastReviewAt === other.lastReviewAt &&
  isSameMemory(one, other);
const isStep = ({ state }: Pick<StudySchedule, 'state'>) => state === 'learning' || state === 'relearning';

/** A reader, and what has to be known of them to tell what is right. */
class Life {
  now = START;
  user!: User;
  options: Partial<StudyOptions> = {};
  decks: Array<{ id: number; settings: DeckSettings }> = [];
  problems: string[] = [];
  /** Cards that they left for another day, so its date is not the one of its answers. */
  putOff = new Set<string>();
  /** Cards that were moved to another deck, whose steps can be others. */
  moved = new Set<string>();
  paused: string[][] = [];
  removed: string[][] = [];
  /** Some dates come from settings, or from answers, that are others now. */
  isChanged = false;
  /** The days between two old answers can be one more or one less in the clock of now. */
  hasOtherClock = false;
  /** Until then a day of the new clock has answers of two of the old one. */
  mixedUntil = 0;
  private readonly roll: () => number;

  constructor(readonly number: number) {
    this.roll = dice(number * 7_919 + 11);
    // The first ones are alike for numbers that are close.
    for (let i = 0; i < 20; i++) this.roll();
  }
  chance = (of: number) => this.roll() < of;
  upTo = (most: number) => this.roll() * most;
  pick = <T>(list: readonly T[]): T => list[Math.floor(this.upTo(list.length))] as T;

  wrong(what: string, more: unknown = '') {
    this.problems.push(`${new Date(this.now).toISOString()} ${what}: ${JSON.stringify(more)}`.slice(0, 1_200));
  }
  async at(ms: number) {
    this.now = Math.max(this.now, Math.round(ms));
    await setClock(this.now);
  }
  settings = () => loadStudySettings(TestDataSource, this.user.id);
  dayOf = async (at: number) => {
    const { timeZone, dayStartHour } = await this.settings();
    return studyDayOf(at, timeZone, dayStartHour);
  };
  rows = (): Promise<StudyCardRow[]> =>
    TestDataSource.query(`SELECT ${CARD_COLUMNS} FROM "StudyCard" c WHERE user_id = $1 ORDER BY id`, [this.user.id]);

  async begin() {
    await startClock(this.now);
    resetStudySourceCaches();
    // Which words come first, and the days that are chosen among several, go by these numbers.
    for (const table of ['StudyCard', 'StudyDeck', 'StudySource']) {
      await TestDataSource.query(`ALTER SEQUENCE "${table}_id_seq" RESTART WITH 1000000`);
    }
    this.user = (await seedCoreFixtures()).users.regular;
    await storeWords(WORDS);
    said.words = WORDS.map(({ id }) => id);
    await TestDataSource.query(`DELETE FROM "WordSet"`);
    await TestDataSource.query(
      `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count)
       VALUES ('jlpt-n5', 'N5', '{"jlptLevels":[5]}', $1::int[], 400),
              ('jlpt-n4', 'N4', '{"jlptLevels":[4]}', $2::int[], 300)`,
      [said.words.slice(0, 400), said.words.slice(400, LISTED)],
    );
    resetWordSetCache();
    this.options = {
      fsrs: this.pick([6, 7]),
      buttons: this.pick([2, 4]),
      learningSteps: this.pick(STEPS),
      relearningSteps: this.pick([[10], [], [1, 10], [1440], [10, 300]]),
      learnAhead: this.pick([0, 20, 60, 720]),
      weekdayLoad: this.pick([EVERY_DAY, [0, 1, 1, 1, 1, 1, 0.5], [0, 1, 0, 1, 0, 1, 0], [1, 0.3, 1, 1, 1, 1, 1]]),
      maxReviews: this.pick([0, 0, 12, 25]),
      countFails: this.chance(0.3),
      pauseNewAbove: this.pick<StudyOptions['pauseNewAbove']>([0, 0, 15, 'day']),
      slipAt: this.pick([0, 4, 6]),
      slipPause: this.chance(0.3),
      failsToday: this.pick([0, 0, 2, 3]),
      longestWait: this.pick([0, 0, 7, 30]),
      order: this.pick(STUDY_ORDERS),
      newPlace: this.pick(['mixed', 'first', 'last']),
    };
    await updateStudySettings(TestDataSource, this.user.id, {
      newPerDay: this.pick([3, 6, 10]),
      retention: this.pick([0.75, 0.85, 0.9, 0.9, 0.95]),
      timeZone: this.pick([
        'UTC',
        'America/New_York',
        'Asia/Tokyo',
        'Europe/Madrid',
        'Australia/Lord_Howe',
        'Asia/Kathmandu',
      ]),
      dayStartHour: this.pick([0, 3, 4, 23]),
      options: this.options,
    });
    for (const list of ['jlpt-n5', 'jlpt-n4', null]) {
      const settings: DeckSettings = this.chance(0.5)
        ? {}
        : {
            ...(this.chance(0.5) ? { retention: this.pick([0.8, 0.93]) } : {}),
            ...(this.chance(0.5) ? { newPerDay: this.pick([1, 4, 7]) } : {}),
            ...(this.chance(0.4) ? { learningSteps: this.pick(STEPS) } : {}),
            ...(this.chance(0.4) ? { maxReviews: this.pick([0, 8]) } : {}),
          };
      const { deck } = await seedDeck(this.user.id, list ? [{ kind: 'word_set', list }] : [], {
        name: list ?? 'Saved',
        settings,
      });
      this.decks.push({ id: deck, settings });
    }
  }
}

type Dealt = Awaited<ReturnType<typeof nextStudyCards>> & ReturnType<typeof sessionFrame>;

/** A page of the site, which keeps its cards as `useReviewSession` does. */
class Page {
  ready: StudySessionCard[] = [];
  /** The ones whose minutes run. */
  waiting: StudySessionCard[] = [];
  outbox: IncomingReview[] = [];
  /** What the page said that each answer led to. */
  private readonly told = new Map<string, StudySchedule>();
  /** What the server had besides, and the cards of today that are done. */
  more = 0;
  newLater = 0;
  done: number | null = null;
  /** When it last asked for cards. */
  private asked = 0;
  private frame!: Dealt;
  private load = new Map<number, number>();

  constructor(private readonly life: Life) {}

  private held = () => [...this.ready, ...this.waiting];
  day = (at: number) => studyDayOf(at, this.frame.rules.timeZone, this.frame.rules.dayStartHour);
  /** The cards of the day, as the page shows them. */
  size = () => (this.done ?? 0) + this.held().length + this.more + this.newLater;
  private ownOf = (deck: number | null) => this.frame.decks.find(({ id }) => id === deck)?.settings ?? {};
  /** Whether a word that comes back leaves the size of the day as it is. */
  isSteady = () =>
    [{}, ...this.frame.decks.map(({ settings }) => settings)].every(
      (own) => !countsEachAnswer(settingsIn(this.frame.settings, own).options),
    );
  private early = () => this.life.now + this.frame.settings.options.learnAhead * MINUTE;

  async ask(): Promise<Dealt> {
    const { life } = this;
    const settings = await life.settings();
    const held = new Map<string, number | null>([
      ...this.outbox.map((one): [string, number | null] => [one.key, one.deckId ?? null]),
      ...this.held().map((card): [string, number | null] => [card.key, card.deck]),
    ]);
    const dealt = {
      ...(await nextStudyCards(TestDataSource, life.user, settings, {
        have: [...held.keys()],
        inDecks: [...held.values()],
        limit: 12,
        locale: 'en',
      })),
      ...sessionFrame(settings),
    };
    this.frame = dealt;
    this.asked = life.now;
    this.load = new Map(dealt.load);
    const words = new Set(this.held().map(({ key }) => parseStudyCardKey(key)?.wordId));
    for (const card of dealt.cards) {
      const { state, dueAt, lastReviewAt } = card.schedule;
      const word = parseStudyCardKey(card.key)?.wordId;
      if (words.has(word)) life.wrong('a word twice in a hand', card.key);
      words.add(word);
      if (state !== 'new' && dueAt > (isStep(card.schedule) ? this.early() : life.now)) {
        life.wrong('a card before its time', card.schedule);
      }
      const isAgain = state === 'review' && this.day(lastReviewAt ?? 0) === this.day(life.now);
      if (isAgain && !life.hasOtherClock) life.wrong('a review twice in a day', card.schedule);
      (isStep(card.schedule) && dueAt > life.now ? this.waiting : this.ready).push(card);
    }
    const { fresh, learning, reviews } = dealt.moreByKind;
    if (fresh + learning + reviews !== dealt.more) life.wrong('the kinds of what is left', dealt.moreByKind);
    if (dealt.cards.length === 0 && dealt.more > 0) life.wrong('more, but no cards', dealt.counts);
    this.more = dealt.more;
    this.newLater = dealt.newLater;
    this.done ??= dealt.done;
    return dealt;
  }

  /** Gets some more cards while the reader goes on. The day has to go on being of the same size. */
  async refill() {
    const before = this.size();
    const learningBefore = this.frame.moreByKind.learning;
    const day = this.day(this.asked);
    await this.send();
    const { cards, moreByKind } = await this.ask();
    // The words begun earlier in the day, whose minutes are up only now: nobody had told the page of them.
    const came = cards.filter(({ schedule }) => isStep(schedule)).length + moreByKind.learning - learningBefore;
    const isSameDay = day === this.day(this.life.now) && !this.life.hasOtherClock;
    if (isSameDay && this.isSteady() && this.size() - came !== before) {
      this.life.wrong('the day has another size', { before, after: this.size(), came, moreByKind });
    }
  }

  /** The card that comes now. */
  next(): StudySessionCard | undefined {
    this.waiting.sort((a, b) => a.schedule.dueAt - b.schedule.dueAt);
    const [first] = this.waiting;
    if (first && first.schedule.dueAt <= this.life.now) return this.waiting.shift();
    if (this.ready.length > 0) return this.ready.shift();
    return this.more === 0 && first && first.schedule.dueAt <= this.early() ? this.waiting.shift() : undefined;
  }

  answer(card: StudySessionCard, rating: StudyRating, at = this.life.now): string {
    const { rules, settings } = this.frame;
    const own = this.ownOf(card.deck);
    const schedule = applyReview(card.schedule, rating, at, {
      rules: rulesIn(rules, own),
      seed: card.key,
      load: (day) => this.load.get(day) ?? 0,
      failed: card.failed,
    });
    if (schedule.state === 'review') {
      const day = this.day(schedule.dueAt);
      this.load.set(day, (this.load.get(day) ?? 0) + 1);
    }
    const clientId = randomUUID();
    const { key, deck: deckId, source: sourceId } = card;
    this.outbox.push({ clientId, key, rating, reviewedAt: at, durationMs: 3_000, segmentId: null, deckId, sourceId });
    this.told.set(clientId, schedule);
    const failed = card.failed + (rating === 1 ? 1 : 0);
    const { slipAt, slipPause } = settingsIn(settings, own).options;
    const isPaused = slipPause && schedule.lapses > card.schedule.lapses && isSlipping(schedule.lapses, slipAt);
    const isEnough = rating === 1 && !!rules.failsToday && failed >= rules.failsToday;
    if (schedule.state === 'review' || isPaused || isEnough) this.done = (this.done ?? 0) + 1;
    else this.waiting.push({ ...card, schedule, failed });
    return clientId;
  }

  /** An answer that they take back at once, before it has been sent or after. */
  async slip(card: StudySessionCard) {
    const { life, done } = this;
    const before = { done, waiting: [...this.waiting], load: new Map(this.load) };
    const clientId = this.answer(card, life.pick<StudyRating>([1, 3]));
    const isSent = life.chance(0.5);
    if (isSent) await this.send();
    await life.at(life.now + 2_000);
    if (isSent) {
      const undone = await undoReview(TestDataSource, life.user.id, clientId);
      const is = undone?.schedule ?? newSchedule();
      const isBack = is.state === 'new' ? card.schedule.state === 'new' : isSameCard(is, card.schedule);
      if (!isBack && !life.hasOtherClock) life.wrong('not as before the answer', { was: card.schedule, is });
    } else this.outbox.pop();
    Object.assign(this, before);
  }

  /** Sends the answers. The server has to give each card what the page said. */
  async send({ isLate = false } = {}): Promise<IncomingReview[]> {
    const { life } = this;
    const sent = this.outbox.splice(0);
    if (sent.length === 0) return sent;
    const { results } = await saveReviews(TestDataSource, life.user.id, sent);
    const last = new Map(sent.map(({ key, clientId }) => [key, clientId]));
    for (const { clientId, key, status, schedule } of results) {
      if (status !== 'saved') life.wrong(`an answer was ${status}`, key);
      const told = this.told.get(clientId);
      if (isLate || life.hasOtherClock || !told || !schedule || last.get(key) !== clientId) continue;
      // The page only knows how many cards the next months have.
      const isFar = Math.max(told.intervalDays, schedule.intervalDays) > 110;
      const days = isFar ? told : schedule;
      const isAsTold =
        isSameCard(told, { ...schedule, traces: told.traces, intervalDays: days.intervalDays }) &&
        told.dueAt === days.dueAt;
      if (!isAsTold) life.wrong('the page said another thing', { key, told, schedule });
    }
    return sent;
  }
}

/** What they answer from memory: how long ago it was counts. */
function ratingOf(life: Life, { schedule }: StudySessionCard): StudyRating {
  const { stability, difficulty, traces, lastReviewAt } = schedule;
  let recall = 0.65;
  if (stability !== null && difficulty !== null && lastReviewAt !== null) {
    const memory = { stability, difficulty, ...(traces ? { traces } : {}) };
    recall = recallAfter(usualWeights(traces ? 7 : 6), memory, (life.now - lastReviewAt) / DAY);
  }
  if (!life.chance(recall * 0.98)) return 1;
  return life.options.buttons === 4 ? life.pick<StudyRating>([2, 3, 3, 3, 4]) : 3;
}

/** They review on the page until nothing is left, or for so many cards. */
async function visit(life: Life, most: number) {
  const page = new Page(life);
  await page.ask();
  const day = page.day(life.now);
  let given = 0;
  let hasAsked = false;
  while (given < most) {
    if (page.ready.length < 5 && page.more > 0) await page.refill();
    const card = page.next();
    if (!card) {
      if (hasAsked) break;
      // New words that waited for the reviews come at the end, with what has come due meanwhile.
      hasAsked = true;
      await page.send();
      const { counts } = await studySummary(TestDataSource, life.user, await life.settings());
      if (counts.due + counts.newLeft === 0) break;
      await page.ask();
      continue;
    }
    hasAsked = false;
    await life.at(life.now + 3_000 + life.upTo(9_000));
    if (life.chance(0.05)) await page.slip(card);
    page.answer(card, ratingOf(life, card));
    given += 1;
    if (life.chance(0.25)) await page.send();
  }
  await page.send();
  if (given === most || page.day(life.now) !== day) return;
  const { cards, counts } = await new Page(life).ask();
  if (cards.some(({ schedule }) => !isStep(schedule))) life.wrong('there was more after the end', counts);
}

/** Another device gets its cards now, and is without a connection until what comes back is called. */
async function away(life: Life): Promise<() => Promise<void>> {
  const page = new Page(life);
  await page.ask();
  let at = life.now + 5 * MINUTE + life.upTo(60 * MINUTE);
  for (const card of page.ready.splice(0)) {
    at += 5_000 + life.upTo(20_000);
    page.answer(card, ratingOf(life, card), Math.round(at));
  }
  for (const card of page.waiting.splice(0)) {
    if (life.chance(0.5)) continue;
    at = Math.max(at + 5_000, card.schedule.dueAt);
    page.answer(card, 3, Math.round(at));
  }
  return async () => {
    if (life.now < at) await life.at(at + MINUTE);
    const sent = await page.send({ isLate: true });
    if (sent.length === 0 || life.chance(0.5)) return;
    // It heard no reply, so it sends them again.
    const { results } = await saveReviews(TestDataSource, life.user.id, sent);
    if (results.some(({ status }) => status !== 'duplicate')) life.wrong('an answer counted twice');
  };
}

/** Something that they do besides answering. */
async function meddle(life: Life) {
  const { id } = life.user;
  const rows = (await life.rows()).filter((row) => row.removed_at === null);
  if (rows.length < 5) return;
  const keys = [...new Set(Array.from({ length: 1 + life.upTo(4) }, () => keyOfRow(life.pick(rows))))];
  const act = (action: Parameters<typeof actOnCards>[2], of = keys) =>
    actOnCards(TestDataSource, id, action, of, { existing: true });
  /** The dates come back in minutes, and a new card has none of its own. */
  const cards = async (of?: readonly string[]) =>
    new Map(
      (await life.rows()).flatMap((row): Array<[string, string]> => {
        const { state, dueAt, intervalDays, reps, lapses, stability } = scheduleOfRow(row);
        const key = keyOfRow(row);
        if (state === 'new' || life.putOff.has(key) || (of && !of.includes(key))) return [];
        return [[key, JSON.stringify([state, Math.round(dueAt / MINUTE), intervalDays, reps, lapses, stability])]];
      }),
    );
  /** Does something and takes it back: they have to be as they were. */
  const forNothing = async (what: string, work: () => Promise<unknown>, of?: readonly string[]) => {
    const before = await cards(of);
    await work();
    if (life.hasOtherClock) return;
    const after = await cards(of);
    for (const [key, was] of before) if (after.get(key) !== was) life.wrong(what, { key, was, is: after.get(key) });
  };

  const things = {
    putOff: async () => {
      await act('later');
      for (const key of keys) life.putOff.add(key);
    },
    putOffAndBack: async () => {
      const mine = [...(await cards(keys)).keys()];
      await forNothing(
        'not as before it was put off',
        async () => {
          await act('later', mine);
          await act('today', mine);
        },
        mine,
      );
    },
    pause: async () => {
      await act('suspend');
      life.paused.push(keys);
    },
    startOver: async () => {
      await act('restart');
      for (const key of keys) life.putOff.delete(key);
    },
    startOverAndBack: () =>
      forNothing(
        'not as before it started over',
        async () => {
          const { undo } = await act('restart');
          await life.at(life.now + 5_000);
          await undoReviews(TestDataSource, id, undo);
        },
        keys,
      ),
    remove: async () => {
      await act('remove');
      life.removed.push(keys);
    },
    changeDeck: async () => {
      await changeDeck(TestDataSource, id, keys, life.pick(life.decks).id);
      for (const key of keys) life.moved.add(key);
      life.isChanged = true;
    },
    moveDates: async () => {
      const settings = await life.settings();
      const told = await previewMovedDates(TestDataSource, id, settings);
      const { batch: _batch, ...done } = await moveDates(TestDataSource, id);
      expect(done).toEqual(told);
      const again = await previewMovedDates(TestDataSource, id, settings);
      if (again.moved > 0) life.wrong('dates that go on moving', { first: done.moved, again: again.moved });
      life.isChanged = false;
    },
    moveDatesAndBack: () =>
      forNothing('not the dates that they had', async () => {
        const { batch } = await moveDates(TestDataSource, id);
        if (batch) await undoMovedDates(TestDataSource, id, batch);
      }),
    undoOldAnswer: async () => {
      const given: Array<{ client_id: string }> = await TestDataSource.query(
        `SELECT client_id FROM "StudyReview" WHERE user_id = $1 AND undone_at IS NULL AND rating > 0
          ORDER BY reviewed_at DESC LIMIT 60`,
        [id],
      );
      if (given.length > 0) await undoReview(TestDataSource, id, life.pick(given).client_id);
      life.isChanged = true;
    },
    changeSettings: async () => {
      await updateStudySettings(TestDataSource, id, {
        retention: life.pick([0.8, 0.9, 0.94]),
        newPerDay: life.pick([3, 6, 10]),
        options: { weekdayLoad: life.pick([EVERY_DAY, [0, 1, 1, 1, 1, 1, 1]]), longestWait: life.pick([0, 12]) },
      });
      life.isChanged = true;
    },
    changeClock: async () => {
      await updateStudySettings(TestDataSource, id, {
        timeZone: life.pick(['UTC', 'America/New_York', 'Asia/Tokyo', 'Europe/Madrid', 'Pacific/Kiritimati']),
        dayStartHour: life.pick([0, 4, 5]),
      });
      life.isChanged = true;
      life.hasOtherClock = true;
      life.mixedUntil = life.now + 2 * DAY;
    },
  };
  await life.pick(Object.values(things))();
}

/** All that is stored of each card, against what its answers say one after another. */
async function checkCards(life: Life) {
  const { timeZone, dayStartHour } = await life.settings();
  const { rulesOf } = await loadRules(TestDataSource, life.user.id);
  const answers: Array<{ card_id: string; rating: number; at: Date; interval: number; state_before: number }> =
    await TestDataSource.query(
      `SELECT card_id, rating, reviewed_at AS at, interval, state_before FROM "StudyReview"
        WHERE user_id = $1 AND undone_at IS NULL ORDER BY card_id, reviewed_at, client_id`,
      [life.user.id],
    );
  const histories = new Map<string, typeof answers>();
  for (const one of answers) histories.set(one.card_id, [...(histories.get(one.card_id) ?? []), one]);
  for (const row of await life.rows()) {
    const key = keyOfRow(row);
    let card = newSchedule();
    for (const { rating, at, interval, state_before: stateBefore } of histories.get(row.id) ?? []) {
      if (rating === 0) {
        card = newSchedule();
        continue;
      }
      if (stateCode(card.state) !== stateBefore) life.wrong('an answer to a card in another state', { key, at, card });
      const review = { rating: rating as StudyRating, reviewedAt: at.getTime(), interval };
      card = replayReview(card, review, { rules: rulesOf(row.deck_id), seed: key });
      if (givenInterval(card) !== interval) life.wrong('an answer that gave another interval', { key, at, card });
    }
    const stored = scheduleOfRow(row);
    const late = card.state === 'new' ? 0 : stored.dueAt - card.dueAt;
    const isOnItsDate = Math.abs(late) <= 1_000 || (late > 0 && life.putOff.has(key));
    const isOnItsStep = stored.step === card.step || life.moved.has(key);
    if (!life.hasOtherClock && !(isSameCard(stored, card) && isOnItsDate && isOnItsStep)) {
      life.wrong('stored is not what its answers say', { key, stored, card });
    }
    if (stored.state !== 'review') continue;
    const day = studyDayOf(stored.dueAt, timeZone, dayStartHour);
    if (stored.intervalDays < 1 || stored.dueAt !== studyDayStart(day, timeZone, dayStartHour)) {
      life.wrong('a review that is not for the start of a day', { key, stored });
    }
    const isFree = rulesOf(row.deck_id).weekdayLoad?.[studyWeekday(day)] === 0;
    if (isFree && !life.isChanged && !life.hasOtherClock && !life.putOff.has(key)) {
      life.wrong('a review on a day off', { key, stored });
    }
  }
  if (life.isChanged || life.hasOtherClock) return;
  const { moved } = await previewMovedDates(TestDataSource, life.user.id, await life.settings());
  if (moved > 0) life.wrong('dates that would move though nothing has changed', moved);
}

/** What each deck has had of the day that it is now. */
async function dayOfDecks(life: Life) {
  const { timeZone, dayStartHour } = await life.settings();
  const from = studyDayStart(await life.dayOf(life.now), timeZone, dayStartHour);
  const rows: Array<{ deck: number; fresh: number; reviews: number; answers: number }> = await TestDataSource.query(
    `SELECT r.deck_id AS deck, count(DISTINCT c.id) FILTER (WHERE state_before = 0)::int AS fresh,
            count(DISTINCT c.id) FILTER (WHERE state_before = 2)::int AS reviews, count(*)::int AS answers
       FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
      WHERE r.user_id = $1 AND reviewed_at >= $2 AND undone_at IS NULL AND rating > 0 GROUP BY 1`,
    [life.user.id, new Date(from)],
  );
  return { from, rows };
}

/** The day so far: neither a deck nor all of them together went over what they can have, wherever its cards went after, and the start page counts what there
 * is. A deck can have had more before they came, with other settings or on a device that was away, but gets none on top. */
async function checkDay(life: Life, before: Awaited<ReturnType<typeof dayOfDecks>>) {
  const settings = await life.settings();
  const { from, rows: done } = await dayOfDecks(life);
  for (const row of life.now < life.mixedUntil ? [] : done) {
    const { newPerDay, options } = settingsIn(settings, life.decks.find(({ id }) => id === row.deck)?.settings ?? {});
    const had = before.from === from ? before.rows.find(({ deck }) => deck === row.deck) : undefined;
    if (row.fresh > Math.max(newPerDay, had?.fresh ?? 0)) life.wrong('too many new words', { row, had, newPerDay });
    if (options.maxReviews > 0 && row.reviews > Math.max(options.maxReviews, had?.reviews ?? 0)) {
      life.wrong('too many reviews', { row, had, options });
    }
  }
  const freshIn = (rows: typeof done) => rows.reduce((sum, { fresh }) => sum + fresh, 0);
  const hadAll = before.from === from ? freshIn(before.rows) : 0;
  if (life.now >= life.mixedUntil && freshIn(done) > Math.max(settings.newPerDay, hadAll)) {
    life.wrong('too many new words in all', { done, hadAll, newPerDay: settings.newPerDay });
  }
  const { today, counts, decks } = await studySummary(TestDataSource, life.user, settings);
  const answers = done.reduce((sum, row) => sum + row.answers, 0);
  if (today.answers !== answers) life.wrong('the answers of today', { told: today.answers, answers });
  const inDecks = (what: 'fresh' | 'learning' | 'due') => decks.reduce((sum, deck) => sum + deck.today[what], 0);
  // Each deck says what it would bring by itself, and the day has room for no more than its own amount.
  const isShared = inDecks('fresh') >= counts.newLeft && decks.every((deck) => deck.today.fresh <= counts.newLeft);
  if (!isShared || inDecks('due') + inDecks('learning') !== counts.due + counts.later) {
    life.wrong('the decks do not add up', { counts, decks: decks.map((deck) => deck.today) });
  }
}

async function play(life: Life) {
  const { id } = life.user;
  let saved = LISTED;
  for (let day = 0; day < DAYS && life.problems.length === 0; day++) {
    await life.at(START + day * DAY + (6 + life.upTo(10)) * 60 * MINUTE);
    if (life.chance(0.25)) {
      const words = WORDS.slice(saved, saved + 1 + life.upTo(6));
      saved += words.length;
      const deckId = life.decks.at(-1)?.id;
      await addCards(
        TestDataSource,
        id,
        words.map((word) => ({ wordId: word.id, reading: word.kana, origin: 'word', deckId })),
      );
    }
    if (life.chance(0.12)) continue;
    const before = await dayOfDecks(life);
    const comeBack = life.chance(0.25) ? await away(life) : null;
    for (let times = life.chance(0.3) ? 2 : 1; times > 0; times--) {
      await visit(life, life.chance(0.2) ? 5 + Math.floor(life.upTo(15)) : 400);
      await life.at(life.now + life.upTo(5 * 60 * MINUTE));
    }
    if (comeBack) {
      await comeBack();
      // The dates of before were given without knowing of its answers.
      life.isChanged = true;
    } else await checkDay(life, before);
    await checkCards(life);
    if (life.chance(0.6)) {
      await meddle(life);
      await checkCards(life);
    }
    const [paused, removed] = [life.paused, life.removed].map((lists) => (life.chance(0.3) ? lists.shift() : null));
    if (paused) await actOnCards(TestDataSource, id, 'resume', paused, { existing: true });
    if (removed) await actOnCards(TestDataSource, id, 'restore', removed, { existing: true });
    // Some weeks they do not come at all.
    if (life.chance(0.03)) day += Math.floor(life.upTo(15));
  }
}

describe('weeks of study', () => {
  for (let number = FIRST; number <= LAST; number++) {
    it(`reader ${number}`, async () => {
      const life = new Life(number);
      await life.begin();
      await play(life);
      expect(life.problems).toEqual([]);
    }, 600_000);
  }
});
