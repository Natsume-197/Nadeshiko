import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnkiDeckRow, AnkiLogRow } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { AddonKept, KeptFile } from '@brigadasos/nadeshiko-shared/ankiKept';
import { MAX_OWN_FILES_BYTES, type StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import type { StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { StudyStats } from '@brigadasos/nadeshiko-shared/studyApi';
import { DAY_MS, studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { dayInAnki, review as reviewOf, seedDeck } from '../helpers/studyFixtures';
import { everythingOf, lookupOf, manyWords, storeWords, type Word } from '../services/study/import/files';

const { folder, send, requestStudyVocabulary, loadWordAttributionLookup } = vi.hoisted(() => ({
  folder: { path: '' },
  send: vi.fn(),
  requestStudyVocabulary: vi.fn(),
  loadWordAttributionLookup: vi.fn(),
}));
vi.mock('@config/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@config/config')>();
  const config = Object.defineProperty({ ...actual.config }, 'USER_DICTIONARIES_DIR', { get: () => folder.path });
  return { ...actual, config };
});
vi.mock('@app/workers/pgBossClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/pgBossClient')>()),
  getPgBoss: () => ({ send }),
}));
vi.mock('@app/workers/studyVocabularyQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/studyVocabularyQueue')>()),
  requestStudyVocabulary,
}));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  loadWordAttributionLookup,
}));

import { AppDataSource } from '@config/database';
import { saveAnswers } from '@app/services/anki/deck/answers';
import { actOnCards } from '@app/services/study/actions';
import { undoImport } from '@app/services/study/import/undo';
import { saveReviews } from '@app/services/study/reviews';
import { loadStudySettings, updateStudySettings } from '@app/services/study/settings';
import { registerStudyImportWorker, type StudyImportJob } from '@app/workers/studyImportQueue';
import {
  type Anki,
  answer,
  app,
  claim,
  done,
  endOfToday,
  type Given,
  linkAnki,
  PRESET,
  remove,
  review,
  sendList,
  sendLog,
  session,
  site,
  sql,
  sync,
  TODAY,
  view,
  views,
  who,
} from '../helpers/ankiDeck';

setupTestSuite();
useRawQueriesAgainstTestDb();

const WORDS = manyWords(7) as [Word, Word, Word, Word, Word, Word, Word];
const [KNOWN, DUE, LATER, SOONER, PAUSED, LEARNT, OTHER] = WORDS;
/** As Anki numbers its cards: the moment they were made. */
const MADE = Date.UTC(2024, 2, 1);
const cardOf = (word: Word) => MADE + WORDS.indexOf(word) * 60_000;
const NO_WORD = MADE + 100 * 60_000;

const STARTED = Date.now();
/** At noon of the study day of so many days ago, and some seconds. Before today's noon, it is when these tests started:
 * an answer in the future is kept as one of now, in another hour of the figures. */
const noon = (daysAgo: number, seconds = 0) =>
  Math.min(endOfToday() - (daysAgo + 1) * DAY_MS + 8 * 3_600_000 + seconds * 1000, STARTED);
const dayOf = (at: Date | number) => studyDayOf(new Date(at).getTime(), 'UTC', 4);
const today = () => dayOf(Date.now());

/** A card there, with what was answered to it. */
interface Theirs {
  row: AnkiDeckRow;
  log: AnkiLogRow[];
  word: string;
}
type Past = [daysAgo: number, ease: StudyRating, days: number];

function studied(word: Word, ...answers: Past[]): Theirs {
  const id = cardOf(word);
  const [ago, , days] = answers.at(-1) as Past;
  const lapses = answers.filter(([, ease], i) => ease === 1 && i > 0).length;
  const last = Math.floor(noon(ago) / 1000);
  return {
    word: word.text,
    row: [id, 77, 2, 2, TODAY - ago + days, days, 0, answers.length, lapses, last, 20, 5],
    log: answers.map(([daysAgo, ease, given], i) => {
      const before = answers[i - 1]?.[2] ?? 0;
      return [noon(daysAgo) + WORDS.indexOf(word), id, ease, given, before, 2500, 4_000, i === 0 ? 0 : 1];
    }),
  };
}
const fresh = (word: Word, place: number): Theirs => ({
  word: word.text,
  row: [cardOf(word), 77, 0, 0, place, 0, 0, 0, 0, null, null, null],
  log: [],
});

const DECK = (): Theirs[] => [
  studied(KNOWN, [60, 3, 9], [51, 4, 30], [21, 3, 26]),
  studied(DUE, [30, 3, 8], [22, 1, 4], [10, 3, 10]),
  fresh(LATER, 9),
  fresh(SOONER, 2),
  { ...studied(PAUSED, [40, 3, 12]), row: studied(PAUSED, [40, 3, 12]).row.with(3, -1) as AnkiDeckRow },
  {
    ...studied(LEARNT, [0, 1, 0]),
    row: [
      cardOf(LEARNT),
      77,
      1,
      1,
      Math.floor(Date.now() / 1000) + 1_800,
      0,
      1001,
      1,
      0,
      Math.floor(noon(0) / 1000),
      1,
      5,
    ],
    log: [[noon(0), cardOf(LEARNT), 1, -1_800, 0, 2500, 4_000, 0]],
  },
  {
    ...studied(KNOWN, [3, 3, 9]),
    word: '彼は、来た。',
    row: studied(KNOWN, [3, 3, 9]).row.with(0, NO_WORD) as AnkiDeckRow,
    log: [],
  },
];

let reader: User;
let other: User;
let anki: Anki;
/** The one of their Anki, and the one here that has it. */
let deck: number;
let mine: number;

/** All that an add-on brings of a deck. */
async function bring(from: Anki, given: Given = {}, cards = DECK()): Promise<number> {
  const rows = cards.map(({ row }) => row);
  const asked = rows.filter(([, , type, queue, due]) => queue >= 0 && (type === 0 || due <= TODAY));
  const list = asked.sort((a, b) => a[4] - b[4]).map(([id, , type]) => (type === 0 ? (`${id}n` as const) : id));
  const { id, status } = await sync(from, { days: [list], rows, ...given });
  expect(status).toBe(204);
  const listed = cards.map(({ row, word }) => ({
    ...{
      row,
      note: row[0],
      main: true,
      word,
      reading: WORDS.find(({ text }) => text === word)?.kana ?? '',
      wordId: null,
    },
  }));
  expect((await sendList(from, id, listed, { history: historyOf(cards) })).status).toBe(204);
  await sendLog(
    from,
    id,
    cards.flatMap(({ log }) => log).sort(([a], [b]) => a - b),
  );
  return id;
}

/** What Anki tells of each day of these. */
function historyOf(cards: readonly Theirs[]) {
  const log = cards.flatMap((card) => card.log);
  const days = [...new Set(log.map(([at]) => dayOf(at)))].sort((a, b) => a - b);
  return days.map((day) => {
    const answers = log.filter(([at]) => dayOf(at) === day);
    return dayInAnki(
      day,
      answers.map(([, , ease, , last]) => [
        last === 0 ? 'learning' : last < 21 ? 'young' : 'mature',
        ease as StudyRating,
      ]),
      {
        words: answers.length,
        ms: 4_000,
        hour: new Date(answers[0]?.[0] ?? 0).getUTCHours(),
        met: answers.filter(([, , , , last]) => last === 0).length,
      },
    );
  });
}

const imports = '/v1/user/study/imports';
const findImport = async (id: string): Promise<StudyImport> => (await request(app).get(`${imports}/${id}`)).body.import;
const undo = (id: string) => request(app).post(`${imports}/${id}/undo`);

/** The worker, as pg-boss has it: does the last thing that was asked for. */
type Handler = (jobs: object[]) => Promise<void>;
let work: Handler;
const doJob = (attempt = 0) => {
  const data: StudyImportJob = send.mock.lastCall?.[1];
  return work([{ id: 'job', data, retryCount: attempt, retryLimit: 2 }]);
};
const keep = (more: object = {}) => site.post('keep', { deck, timeZone: 'UTC', ...more });
/** Does it while something else is asked for: it gets its turn after so many steps. */
async function doJobWhile(step: number, other: () => Promise<unknown>) {
  const transaction = TestDataSource.transaction.bind(TestDataSource);
  let steps = 0;
  let along: Promise<unknown> | undefined;
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: never) => {
    steps += 1;
    if (steps === step) along = other();
    return transaction(run);
  }) as never);
  await doJob();
  await along;
  expect(along).toBeDefined();
}
/** Keeps the deck, to the end. */
async function keepIt(more: object = {}): Promise<string> {
  const { body, status } = await keep(more);
  expect(status).toBe(202);
  await doJob();
  return body.import.id;
}

type Card = Record<string, unknown> & { word_id: number; due_at: Date; created_at: Date };
/** The cards that the reader has here, by their word. */
const cards = async (): Promise<Record<string, Card>> => {
  const rows: Card[] = await sql(`SELECT * FROM "StudyCard" WHERE user_id = $1 AND removed_at IS NULL`, [reader.id]);
  return Object.fromEntries(rows.map((row) => [WORDS.find(({ id }) => id === row.word_id)?.text, row]));
};
/** Every answer to the card of a word, as it is written down. */
const answersTo = async (
  word: Word,
): Promise<Array<{ id: string; at: Date; rating: number; interval: number; origin: number }>> =>
  sql(
    `SELECT r.client_id AS id, r.reviewed_at AS at, r.rating, r.interval, r.origin
       FROM "StudyReview" r JOIN "StudyCard" c ON c.id = r.card_id
      WHERE c.user_id = $1 AND c.word_id = $2 AND r.undone_at IS NULL ORDER BY r.reviewed_at`,
    [reader.id, word.id],
  );
/** What was done on each day, as the charts say it. */
const figures = async () => {
  const of = async (path: string) => (await request(app).get(`/v1/user/study/stats${path}?days=90&timeZone=UTC`)).body;
  const { points, hours, buttons, timed, studied: days }: StudyStats = await of('');
  return { points, hours, buttons, timed, days, history: await of('/history') };
};
const deckHere = async () =>
  (await sql('SELECT id, name, settings, anki_deck_id AS anki FROM "StudyDeck" WHERE id = $1', [mine]))[0];

beforeAll(() => {
  folder.path = mkdtempSync(join(tmpdir(), 'kept-files-'));
});
afterAll(() => rmSync(folder.path, { recursive: true, force: true }));

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  send.mockReset().mockResolvedValue('job');
  requestStudyVocabulary.mockReset().mockResolvedValue(undefined);
  loadWordAttributionLookup.mockReset().mockResolvedValue(lookupOf(WORDS));
  await registerStudyImportWorker({
    work: async (_queue: string, _options: object, handler: Handler) => {
      work = handler;
    },
  } as never);
  await storeWords(WORDS);
  const { users } = await seedCoreFixtures();
  reader = users.kevin;
  other = users.david;
  Object.assign(who, { signedIn: reader, others: [other], impersonatedBy: undefined });
  anki = await linkAnki(reader);
  await site.put({ name: 'Mining' });
  deck = await bring(anki);
  [{ id: mine }] = await sql('SELECT id FROM "StudyDeck" WHERE anki_deck_id = $1', [deck]);
});

describe('a deck of Anki that stays only here', () => {
  it('has all its cards, where they were and with every answer', async () => {
    expect(await view()).toMatchObject({ cards: 7, onlyThere: 1, whole: true, leaving: null });
    const given = await answer(cardOf(DUE), 3);
    await review(given);
    const { body } = await keep();
    expect(body.import).toMatchObject({ source: 'anki', kept: 'Mining', status: 'applying', progress: 0, found: null });
    expect(await view()).toMatchObject({ name: 'Mining', leaving: body.import.id });
    await doJob();

    expect(await findImport(body.import.id)).toMatchObject({
      status: 'done',
      progress: 1,
      cards: 6,
      found: { words: 6, merged: 0, reviews: 9 },
    });
    expect(requestStudyVocabulary).toHaveBeenCalledWith(reader.id);
    expect(await views()).toEqual([]);
    expect(await deckHere()).toMatchObject({ name: 'Mining', anki: null });

    const now = await cards();
    expect(Object.keys(now)).toHaveLength(6);
    expect(Object.values(now).every(({ deck_id, added_from }) => deck_id === mine && added_from === 'anki')).toBe(true);
    const of = (word: Word) => now[word.text] as Card;
    const dueIn = (word: Word) => dayOf(of(word).due_at) - today();
    expect(of(KNOWN)).toMatchObject({ state: 2, interval_days: 26, reps: 3, lapses: 0, suspended_at: null });
    expect(dueIn(KNOWN)).toBe(5);
    expect(of(DUE)).toMatchObject({ state: 2, interval_days: given.interval, reps: 4, lapses: 1 });
    expect(dueIn(DUE)).toBe(given.interval);
    expect(of(PAUSED)).toMatchObject({ state: 2, suspended_at: expect.any(Date) });
    expect(of(LEARNT)).toMatchObject({ state: 1 });
    expect(Math.abs(of(LEARNT).due_at.getTime() - Date.now() - 1_800_000)).toBeLessThan(5_000);
    // The new ones come in the order they had.
    expect([of(SOONER).state, of(LATER).state]).toEqual([0, 0]);
    expect(of(SOONER).created_at.getTime()).toBeLessThan(of(LATER).created_at.getTime());
    expect(of(KNOWN).created_at.getTime()).toBe(cardOf(KNOWN));

    // The ones of Anki, and the one that was given here.
    expect((await answersTo(KNOWN)).map(({ at, rating, interval }) => [dayOf(at) - today(), rating, interval])).toEqual(
      [
        [-60, 3, 9],
        [-51, 4, 30],
        [-21, 3, 26],
      ],
    );
    const due = await answersTo(DUE);
    expect(due.map(({ rating, origin }) => [rating, origin])).toEqual([
      [3, 1],
      [1, 1],
      [3, 1],
      [3, 0],
    ]);
    expect(due.at(-1)).toMatchObject({ id: given.clientId, interval: given.interval });
  });

  it('leaves for tomorrow what was left for it there', async () => {
    await sql('UPDATE "AnkiEntry" SET buried_until = $2 WHERE card_id = ANY($1)', [
      [cardOf(DUE), cardOf(KNOWN)],
      new Date(endOfToday()),
    ]);
    await keepIt();
    const now = await cards();
    expect([DUE, KNOWN].map(({ text }) => dayOf((now[text] as Card).due_at) - today())).toEqual([1, 5]);
  });

  it('makes one of the cards that have the same word', async () => {
    const again = studied(DUE, [5, 3, 9]);
    const row = again.row.with(0, NO_WORD + 1) as AnkiDeckRow;
    const log = again.log.map((one) => one.with(1, NO_WORD + 1) as AnkiLogRow);
    await bring(anki, {}, [...DECK(), { ...again, row, log }]);
    expect(await view()).toMatchObject({ cards: 8, onlyThere: 2 });
    await keepIt();
    expect(Object.keys(await cards())).toHaveLength(6);
    expect((await answersTo(DUE)).map(({ at }) => dayOf(at) - today())).toEqual([-30, -22, -10, -5]);
  });

  it('tells their Anki nothing, and goes on as it was for the reader until then', async () => {
    const first = await answer(cardOf(DUE), 3);
    await review(first);
    const { body } = await keep();
    expect((await session()).ready).toBe(true);
    expect((await session()).cards.map(({ id }) => id)).toEqual([cardOf(SOONER), cardOf(LATER)]);

    expect(await anki.decks()).toEqual([]);
    expect(await claim(anki)).toEqual([]);
    expect((await sendList(anki, deck, [])).status).toBe(404);
    expect((await site.post('undo', { clientId: first.clientId })).status).toBe(409);
    expect((await remove(true)).status).toBe(400);
    const again = await keep();
    expect(again.body.import.id).toBe(body.import.id);
    expect(send).toHaveBeenCalledOnce();

    // An answer in the middle of it, when its card is already one of here.
    const late = await answer(cardOf(SOONER), 3);
    const second = await answer(cardOf(LATER), 4);
    await doJobWhile(2, () => saveAnswers(AppDataSource, reader.id, [late, second]));

    expect(await views()).toEqual([]);
    expect(await answersTo(SOONER)).toMatchObject([
      { id: late.clientId, rating: 3, origin: 0, interval: late.interval },
    ]);
    expect(await answersTo(LATER)).toMatchObject([{ id: second.clientId, rating: 4, interval: second.interval }]);
    const now = await cards();
    expect(now[LATER.text]).toMatchObject({ state: 2, interval_days: second.interval });
    expect(await claim(anki)).toEqual([]);
    // Nor is it asked again for all the answers of a deck that was here already.
    expect((await anki.get('/state')).body.imported).toBeNull();
  });

  it('is set up as it was there, but for what is the same or said here already', async () => {
    const preset = {
      ...PRESET,
      desiredRetention: 0.85,
      new: { delays: [5, 10, 2_000], perDay: 40 },
      rev: { perDay: 150 },
    };
    await bring(anki, { preset, newLimit: 7, presetInside: { ...PRESET, desiredRetention: 0.75, new: { perDay: 3 } } });
    await sql(`UPDATE "StudyDeck" SET settings = '{"maxReviews": 80, "newOrder": "random"}' WHERE id = $1`, [mine]);
    const id = await keepIt();
    expect((await deckHere()).settings).toEqual({
      newPerDay: 7,
      maxReviews: 80,
      newOrder: 'random',
      retention: 0.85,
      learningSteps: [5, 10],
    });
    // The reader had chosen nothing here: the days are the ones of their Anki, and the rest is as for anybody.
    expect(await loadStudySettings(TestDataSource, reader.id)).toMatchObject({ dayStartHour: 4, newPerDay: 10 });

    await sql(`UPDATE "StudyDeck" SET settings = settings || '{"newPerDay": 9}' WHERE id = $1`, [mine]);
    expect((await undo(id)).status).toBe(200);
    // What they have changed since stays.
    expect((await deckHere()).settings).toEqual({ newPerDay: 9, maxReviews: 80, newOrder: 'random' });
  });

  it('is studied with the buttons they used', async () => {
    await bring(anki, { ratings: [20, 30, 200, 40] });
    const buttons = async () => (await loadStudySettings(TestDataSource, reader.id)).options.buttons;
    expect(await buttons()).toBe(4);
    await keepIt();
    expect(await buttons()).toBe(4);
  });

  it('counts in the figures once', async () => {
    await review(await answer(cardOf(DUE), 3), await answer(cardOf(SOONER), 3));
    const before = await figures();
    expect(before.timed.answers).toBe(10);
    const { body } = await keep();
    expect(await figures()).toEqual(before);
    await doJob();
    expect(await figures()).toEqual(before);

    await undo(body.import.id);
    // What Anki has of it comes with it.
    await bring(anki);
    expect(await figures()).toEqual(before);
  });

  it('joins the words that they study here too, which stay as they are', async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: 'UTC' });
    const { deck: shows } = await seedDeck(reader.id, [], { name: 'Shows' });
    const asked = { id: KNOWN.id, kana: [KNOWN.kana] };
    const here = reviewOf(asked, 3, noon(90), { deckId: shows });
    await saveReviews(TestDataSource, reader.id, [here]);
    await actOnCards(TestDataSource, reader.id, 'suspend', [`${KNOWN.id}:${KNOWN.kana}:reading`]);
    const before = await everythingOf(reader.id);

    const id = await keepIt();
    expect(await findImport(id)).toMatchObject({ found: { words: 5, merged: 1 } });
    const now = await cards();
    expect(now[KNOWN.text]).toMatchObject({ deck_id: shows, suspended_at: expect.any(Date), interval_days: 26 });
    expect((await answersTo(KNOWN)).map(({ origin }) => origin)).toEqual([0, 1, 1, 1]);

    await undo(id);
    expect(await everythingOf(reader.id)).toEqual(before);
  });

  it('brings back a word that they had deleted here, also when it is new there', async () => {
    await seedDeck(reader.id, []);
    const asked = { id: LATER.id, kana: [LATER.kana] };
    await saveReviews(TestDataSource, reader.id, [reviewOf(asked, 3, noon(90))]);
    await actOnCards(TestDataSource, reader.id, 'remove', [`${LATER.id}:${LATER.kana}:reading`]);
    expect((await cards())[LATER.text]).toBeUndefined();
    await keepIt();
    expect((await cards())[LATER.text]).toMatchObject({ deck_id: mine });
  });

  it('leaves the other decks and what says where their words are', async () => {
    const core = [{ ...fresh(OTHER, 1), row: fresh(OTHER, 1).row.with(1, 55) as AnkiDeckRow }];
    await site.put({ name: 'Core' });
    await bring(anki, { name: 'Core', ankiId: 55 }, core);
    const query = async () => (await sql('SELECT decks_query FROM "AnkiSyncConfig"'))[0].decks_query;
    expect(await query()).toContain('Mining');
    await keepIt();
    expect(await views()).toMatchObject([{ name: 'Core', status: 'ready', leaving: null }]);
    expect(await query()).toBe('deck:"Core" -is:new -is:suspended');
    expect((await anki.decks()).map(({ name }) => name)).toEqual(['Core']);
  });

  it('is one of theirs whose cards have come', async () => {
    who.signedIn = other;
    expect((await keep()).status).toBe(404);
    who.signedIn = reader;
    expect((await keep({ deck: 'x' })).status).toBe(400);
    expect((await keep({ deck: deck + 1 })).status).toBe(404);
    // One that is new here, one without its history, and one with no words.
    const { body } = await site.put({ name: 'Core' });
    const core = body.decks.at(-1).id;
    expect((await keep({ deck: core })).status).toBe(400);
    await sync(anki, { name: 'Core', ankiId: 55, days: [[1]] });
    const listed = {
      row: studied(OTHER, [30, 3, 9]).row,
      note: 1,
      main: true,
      word: OTHER.text,
      reading: '',
      wordId: null,
    };
    const history = historyOf([studied(OTHER, [30, 3, 9])]);
    await sendList(anki, core, [listed], { history });
    expect((await views()).map(({ whole }) => whole)).toEqual([true, false]);
    expect((await keep({ deck: core })).status).toBe(400);
    await sendLog(anki, core, studied(OTHER, [30, 3, 9]).log);
    await sendList(anki, core, [{ ...listed, word: '彼は、来た。' }], { history });
    expect((await views())[1]).toMatchObject({ whole: true, cards: 1, onlyThere: 1 });
    expect((await keep({ deck: core })).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
    // Nor while a file is coming in.
    await sql(
      `INSERT INTO "StudyBatch" (user_id, kind, status, summary, before)
               VALUES ($1, 'import', 'applying', '{"source": "jiten", "cards": 1}', '{}')`,
      [reader.id],
    );
    expect((await keep()).status).toBe(409);
  });

  it('goes on from where it was when it could not end', async () => {
    const { body } = await keep();
    const transaction = TestDataSource.transaction.bind(TestDataSource);
    const cut = vi.spyOn(AppDataSource, 'transaction');
    let steps = 0;
    cut.mockImplementation((async (run: (db: unknown) => Promise<unknown>) => {
      steps += 1;
      if (steps === 3) throw new Error('the process died');
      return transaction(run as never);
    }) as never);
    await expect(doJob(2)).rejects.toThrow('the process died');
    cut.mockImplementation(((run: never) => transaction(run)) as never);

    // Their Anki has it again meanwhile, and what is answered to it.
    expect(await findImport(body.import.id)).toMatchObject({ status: 'failed' });
    expect(await view()).toMatchObject({ leaving: null });
    expect(await anki.decks()).toMatchObject([{ id: deck }]);
    const late = await answer(cardOf(DUE), 1);
    await review(late);
    const again = await keep();
    expect(again.body.import).toMatchObject({ id: body.import.id, status: 'applying' });
    await doJob();

    expect(await views()).toEqual([]);
    expect((await answersTo(DUE)).at(-1)).toMatchObject({ id: late.clientId, rating: 1 });
    expect(await answersTo(KNOWN)).toHaveLength(3);
    expect(Object.keys(await cards())).toHaveLength(6);
  });
});

describe('taking it back', () => {
  it('leaves everything as it was, and what was not in Anki goes there', async () => {
    const [taken, waits] = [await answer(cardOf(DUE), 3), await answer(cardOf(SOONER), 4)];
    await review(taken);
    await claim(anki);
    await done(anki, [{ id: taken.clientId, row: taken.reviewedAt }]);
    await review(waits);
    const before = await everythingOf(reader.id);
    const id = await keepIt();
    expect(Object.keys(await cards())).toHaveLength(6);

    expect((await undo(id)).status).toBe(200);
    expect(await everythingOf(reader.id)).toEqual(before);
    expect(await views()).toMatchObject([{ name: 'Mining', status: 'asked', waiting: 1 }]);
    expect((await deckHere()).anki).toBe((await view()).id);
    expect(await claim(anki)).toEqual([]);
    await bring(anki);
    expect(await view()).toMatchObject({ status: 'ready', cards: 7 });
    expect(await claim(anki)).toMatchObject([{ id: waits.clientId, card: cardOf(SOONER) }]);
    // Once is enough.
    expect((await undo(id)).status).toBe(200);
    expect(await views()).toHaveLength(1);
  });

  it('works while its cards come in', async () => {
    const before = await everythingOf(reader.id);
    const { body } = await keep();
    await doJobWhile(2, () => undoImport(AppDataSource, reader.id, Number(body.import.id)));
    // It never left, so it is the same one.
    expect(await views()).toMatchObject([{ id: deck, status: 'ready', leaving: null }]);
    expect(await everythingOf(reader.id)).toEqual(before);
    expect(await anki.decks()).toMatchObject([{ id: deck, status: 'ready' }]);
  });

  it('needs an Anki that has it', async () => {
    const id = await keepIt();
    const now = await everythingOf(reader.id);
    await sql('DELETE FROM "AnkiLink"');
    expect((await undo(id)).status).toBe(400);
    expect(await everythingOf(reader.id)).toEqual(now);
    expect(await findImport(id)).toMatchObject({ status: 'done' });

    await linkAnki(reader, ['Mining']);
    expect((await undo(id)).status).toBe(200);
    expect(await cards()).toEqual({});
  });

  it('puts it in a deck of its own when the one it was in is gone', async () => {
    const id = await keepIt();
    await request(app).delete(`/v1/user/study/decks/${mine}`).send({});
    expect((await undo(id)).status).toBe(200);
    expect(await views()).toMatchObject([{ name: 'Mining', status: 'asked' }]);
    const [made] = await sql('SELECT id FROM "StudyDeck" WHERE anki_deck_id IS NOT NULL');
    expect(made.id).not.toBe(mine);
  });

  it('keeps what they answered since', async () => {
    const id = await keepIt();
    const since = reviewOf({ id: KNOWN.id, kana: [KNOWN.kana] }, 3, Date.now(), {});
    await saveReviews(TestDataSource, reader.id, [since]);
    await undo(id);
    expect(Object.keys(await cards())).toEqual([KNOWN.text]);
    expect(await answersTo(KNOWN)).toMatchObject([{ id: since.clientId }]);
  });
});

describe('what its cards had of their own there', () => {
  const PNG = Buffer.from('\x89PNG\r\n\x1a\ncontent', 'latin1');
  const MP3 = Buffer.from('ID3content', 'latin1');
  const FIELDS = ['Word', 'Sentence', 'Translation', 'Picture', 'SentenceAudio', 'WordAudio', 'Meaning', 'Notes'];
  type Note = { card: number; guid: string; fields: string[] };
  /** A note as people mine them, with all that it can have. */
  const mined = (word: Word, more: Partial<Record<string, string>> = {}): Note => {
    const n = WORDS.indexOf(word);
    const usual: Record<string, string> = {
      Word: word.text,
      Sentence: `昨日は<b>${word.text}</b>を見たよ`,
      Translation: `I saw ${n} yesterday`,
      Picture: `<img src="${n}.png">`,
      SentenceAudio: `[sound:${n}.mp3]`,
      WordAudio: `[sound:word-${n}.mp3]`,
      Meaning: `thing ${n}`,
    };
    return { card: cardOf(word), guid: `guid${n}`, fields: FIELDS.map((name) => more[name] ?? usual[name] ?? '') };
  };
  const filesOf = (notes: readonly Note[]) =>
    notes
      .flatMap(({ fields }) => [...fields.join().matchAll(/src="([^"]+)"|sound:([^\]]+)\]/g)])
      .map(([, picture, sound = '']) => (picture ? [picture, 20_000] : [sound, MP3.length]));
  const sendNotes = (from: Anki, id: string, notes: Note[], more: object = {}) =>
    from.post('/kept/notes', {
      ...{ deck: Number(id), fields: FIELDS, word: 0, samples: notes.map(({ fields }) => fields), notes },
      ...{ files: filesOf(notes), ...more },
    });
  const end = (from: Anki, id: string, gone: number[] = []) => from.post('/kept/done', { deck: Number(id), gone });
  const wanted = async (from = anki): Promise<AddonKept> => (await from.get('/kept')).body;
  const waits = async (from = anki): Promise<number> => (await from.get('/state')).body.kept;
  const keptHere = async () => (await site.get()).body.kept;
  const sendFiles = (files: ReadonlyArray<[KeptFile, Buffer]>) =>
    anki.files(
      '/kept/files',
      { files: files.map(([[card, file], bytes]) => [card, file, bytes.length]) },
      files.map(([, bytes]) => bytes),
    );
  const contentOf = ([, , name]: KeptFile) => (name.endsWith('.png') ? PNG : MP3);
  /** What each word has here, by its text. */
  const own = async () => {
    const rows = await sql(
      `SELECT c.word_id AS id, o.sentence, o.marked, o.translation,
              array_agg(f.name ORDER BY f.file) FILTER (WHERE f.key IS NOT NULL) AS files
         FROM "StudyOwnScene" o JOIN "StudyCard" c ON c.id = o.card_id LEFT JOIN "StudyOwnFile" f ON f.card_id = c.id
        WHERE c.user_id = $1 GROUP BY c.id, o.card_id`,
      [reader.id],
    );
    return Object.fromEntries(
      rows.map(({ id, ...row }: { id: number }) => [WORDS.find((w) => w.id === id)?.text, row]),
    );
  };
  const SIX = [KNOWN, DUE, LATER, SOONER, PAUSED, LEARNT];

  it('comes afterwards from their Anki, first its notes and then their files', async () => {
    expect(await waits()).toBe(0);
    const id = await keepIt();
    expect(await waits()).toBe(6);
    expect(await keptHere()).toEqual([{ id: Number(id), deck: mine, files: null, full: false }]);
    expect(await wanted()).toEqual({ decks: [{ id: Number(id), cards: SIX.map(cardOf) }], files: [] });

    // One that is only text, and one that is no longer there.
    const notes = [mined(KNOWN), mined(DUE), mined(LATER, { WordAudio: '' }), mined(PAUSED)];
    const text = mined(SOONER, { Picture: '', SentenceAudio: '', WordAudio: '' });
    expect((await sendNotes(anki, id, [...notes.slice(0, 2), text])).status).toBe(204);
    // Cut there, it goes on with the rest.
    expect(await wanted()).toEqual({
      decks: [{ id: Number(id), cards: [LATER, PAUSED, LEARNT].map(cardOf) }],
      files: [],
    });
    expect((await sendNotes(anki, id, notes)).status).toBe(204);
    expect((await end(anki, id, [cardOf(LEARNT)])).status).toBe(204);

    const { decks, files } = await wanted();
    expect(decks).toEqual([]);
    const now = await cards();
    const at = (word: Word) => Number((now[word.text] as Card).id);
    // The next to come up goes first, and the paused one last.
    expect([...new Set(files.map(([card]) => card))]).toEqual([DUE, KNOWN, LATER, PAUSED].map(at));
    expect(files.slice(0, 3)).toEqual([
      [at(DUE), 0, '1.png', 20_000, Number(id)],
      [at(DUE), 1, '1.mp3', MP3.length, Number(id)],
      [at(DUE), 2, 'word-1.mp3', MP3.length, Number(id)],
    ]);
    expect(await waits()).toBe(11);
    expect(await keptHere()).toMatchObject([{ files: { here: 0, all: 11 } }]);
    // They have nothing to choose again for these.
    expect((await request(app).get('/v1/user/study/files')).body).toMatchObject({ files: 0, missing: 0 });
    expect((await request(app).get('/v1/user/study/files/missing')).body.files).toEqual([]);

    expect((await sendFiles(files.slice(0, 4).map((one) => [one, contentOf(one)]))).body).toEqual({
      saved: 4,
      full: false,
    });
    expect(await keptHere()).toMatchObject([{ files: { here: 4, all: 11 } }]);
    // One is not there any more.
    const rest = files.slice(4);
    const [lost] = rest.slice(-1);
    await sendFiles(rest.map((one) => [one, one === lost ? Buffer.alloc(0) : contentOf(one)]));
    expect(await waits()).toBe(0);
    expect(await keptHere()).toEqual([]);
    expect(await own()).toEqual({
      [KNOWN.text]: {
        ...{
          sentence: `昨日は${KNOWN.text}を見たよ`,
          marked: [3, 3 + KNOWN.text.length],
          translation: 'I saw 0 yesterday',
        },
        files: ['0.png', '0.mp3', 'word-0.mp3'],
      },
      [DUE.text]: expect.objectContaining({ files: ['1.png', '1.mp3', 'word-1.mp3'] }),
      [LATER.text]: expect.objectContaining({ files: ['2.png', '2.mp3'] }),
      [PAUSED.text]: expect.objectContaining({ files: ['4.png', '4.mp3'] }),
    });
  });

  /** What is written on the card of a word. */
  const textsOf = async (word: Word) => {
    const { meaning, note } = (await cards())[word.text] ?? {};
    return [meaning, note];
  };

  it('says what its words mean, but for what they wrote here', async () => {
    await updateStudySettings(TestDataSource, reader.id, { timeZone: 'UTC' });
    await seedDeck(reader.id, []);
    const here = [KNOWN, DUE].map((word) => reviewOf({ id: word.id, kana: [word.kana] }, 3, noon(90)));
    await saveReviews(TestDataSource, reader.id, here);
    await sql(`UPDATE "StudyCard" SET meaning = 'mine' WHERE user_id = $1 AND word_id = $2`, [reader.id, KNOWN.id]);
    // One that comes back with its deck, and gets its meaning later.
    await actOnCards(TestDataSource, reader.id, 'remove', [`${DUE.id}:${DUE.kana}:reading`]);
    const before = await everythingOf(reader.id);

    const id = await keepIt();
    await sendNotes(anki, id, [mined(KNOWN, { Notes: 'from a show' }), mined(DUE), mined(LATER, { Meaning: '' })]);
    expect(await textsOf(KNOWN)).toEqual(['mine', 'from a show']);
    expect(await textsOf(DUE)).toEqual(['thing 1', null]);
    expect(await textsOf(LATER)).toEqual([null, null]);

    await undo(id);
    expect(await everythingOf(reader.id)).toEqual(before);
  });

  it('says all that a word means when it was on several cards, which can come apart', async () => {
    const again = MADE + 200 * 60_000;
    const row = fresh(LATER, 10).row.with(0, again) as AnkiDeckRow;
    await bring(anki, {}, [...DECK(), { ...fresh(LATER, 10), row }]);
    const id = await keepIt();
    await sendNotes(anki, id, [mined(LATER, { Meaning: 'to hear', Notes: 'of sounds' })]);
    await sendNotes(anki, id, [{ ...mined(LATER, { Meaning: 'to ask; to hear' }), card: again }]);
    expect(await textsOf(LATER)).toEqual(['to hear; to ask', 'of sounds']);
  });

  it('leaves what they have written or taken out since', async () => {
    const id = await keepIt();
    const notes = [mined(KNOWN, { Notes: 'from a show' }), mined(DUE)];
    // It comes again with an Anki that has the files.
    await sendNotes(await linkAnki(reader), id, notes, { files: [] });
    expect(await textsOf(KNOWN)).toEqual(['thing 0', 'from a show']);
    await sql(`UPDATE "StudyCard" SET meaning = NULL, note = 'mine' WHERE user_id = $1 AND word_id = $2`, [
      reader.id,
      KNOWN.id,
    ]);
    await sendNotes(anki, id, notes);
    expect(await textsOf(KNOWN)).toEqual([null, 'mine']);
    expect(await textsOf(DUE)).toEqual(['thing 1', null]);
  });

  it('waits for the Anki that has the files, but not for what the notes say', async () => {
    const id = await keepIt();
    const notes = SIX.map((word) => mined(word));
    const phone = await linkAnki(reader);
    expect((await sendNotes(phone, id, notes, { files: [] })).status).toBe(204);
    expect((await end(phone, id)).status).toBe(204);
    expect(await waits()).toBe(6);
    expect(await textsOf(LATER)).toEqual(['thing 2', null]);
    await sendNotes(anki, id, notes);
    await end(anki, id);
    expect((await wanted()).files).toHaveLength(18);
  });

  it('does not wait for some that are nowhere, once the others are here', async () => {
    const id = await keepIt();
    const [first, ...others] = SIX.map((word) => mined(word));
    await sendNotes(anki, id, [first!, ...others], { files: filesOf(others) });
    expect((await wanted()).decks).toEqual([{ id: Number(id), cards: [cardOf(KNOWN)] }]);
    await end(anki, id);
    expect((await wanted()).decks).toEqual([]);
  });

  it('is not what is on many of the notes', async () => {
    const id = await keepIt();
    await sendNotes(anki, id, [mined(KNOWN, { Picture: '<img src="logo.png">' }), mined(DUE)]);
    await sql(
      `WITH made AS (INSERT INTO "StudyCard" (user_id, word_id, reading, added_from)
                     SELECT $1, $2, 'r' || n, 'anki' FROM generate_series(1, 20) n RETURNING id),
            scenes AS (INSERT INTO "StudyOwnScene" (card_id, batch_id) SELECT id, $3 FROM made RETURNING card_id)
       INSERT INTO "StudyOwnFile" (card_id, file, user_id, name, size) SELECT card_id, 0, $1, 'logo.png', 20000 FROM scenes`,
      [reader.id, OTHER.id, id],
    );
    await end(anki, id);
    expect((await wanted()).files.map(([, , name]) => name).sort()).toEqual(
      ['0.mp3', '1.mp3', '1.png', 'word-0.mp3', 'word-1.mp3'].sort(),
    );
  });

  it('is not asked for a card that has something of its own here, unless nothing says what it means', async () => {
    const first = await keepIt();
    await sendNotes(anki, first, [mined(KNOWN), mined(DUE, { Meaning: '' })]);
    await end(anki, first, SIX.slice(2).map(cardOf));
    await sendFiles((await wanted()).files.map((one) => [one, contentOf(one)]));
    const inCore = (one: Theirs) => ({ ...one, row: one.row.with(1, 55) as AnkiDeckRow });
    await site.put({ name: 'Core' });
    deck = await bring(anki, { name: 'Core', ankiId: 55 }, [
      ...[KNOWN, DUE].map((word) => inCore(studied(word, [30, 3, 9]))),
      inCore(fresh(OTHER, 1)),
    ]);
    const second = await keepIt();
    expect((await wanted()).decks).toEqual([{ id: Number(second), cards: [DUE, OTHER].map(cardOf) }]);
    await sendNotes(anki, String(second), [mined(DUE, { Meaning: 'a thing', Sentence: `${DUE.text}だ、これが。` })]);
    expect(await textsOf(DUE)).toEqual(['a thing', null]);
    expect((await own())[DUE.text]).toMatchObject({ sentence: `昨日は${DUE.text}を見たよ` });
  });

  it('goes when the deck is taken back, and nothing more comes', async () => {
    const before = await everythingOf(reader.id);
    const id = await keepIt();
    await sendNotes(anki, id, [mined(KNOWN), mined(DUE)]);
    await undo(id);
    expect(await everythingOf(reader.id)).toEqual(before);
    expect(await waits()).toBe(0);
    expect((await sendNotes(anki, id, [mined(LATER)])).status).toBe(204);
    expect(await own()).toEqual({});
    expect(await sql('SELECT 1 FROM "AnkiKeptCard"')).toEqual([]);
    expect((await request(app).delete(`/v1/user/anki/deck/kept/${id}`).send({})).status).toBe(404);
  });

  it('stops when they leave it as it is, and what is here stays', async () => {
    const id = await keepIt();
    await sendNotes(anki, id, [mined(KNOWN), mined(DUE)]);
    await end(anki, id, [cardOf(LATER)]);
    const { files } = await wanted();
    await sendFiles(files.slice(0, 1).map((one) => [one, contentOf(one)]));
    // What they say of the files they have to choose again is not about these.
    await request(app).delete('/v1/user/study/files?missing=1').send({});
    expect(await waits()).toBe(files.length - 1);
    who.signedIn = other;
    expect((await request(app).delete(`/v1/user/anki/deck/kept/${id}`).send({})).status).toBe(404);
    who.signedIn = reader;
    const { body } = await request(app).delete(`/v1/user/anki/deck/kept/${id}`).send({});
    expect(body.kept).toEqual([]);
    expect(await waits()).toBe(0);
    expect(await own()).toMatchObject({ [DUE.text]: { files: ['1.png'] }, [KNOWN.text]: { files: null } });
  });

  it('is waited for no more when they delete all that they have of their own', async () => {
    const id = await keepIt();
    await sendNotes(anki, id, [mined(KNOWN)]);
    await request(app).delete('/v1/user/study/files').send({});
    expect(await waits()).toBe(0);
    expect(await own()).toEqual({});
  });

  it('says when there is no room for it', async () => {
    const id = await keepIt();
    await sendNotes(
      anki,
      id,
      SIX.map((word) => mined(word)),
    );
    const { files } = await wanted();
    await sendFiles([[files[0] as KeptFile, PNG]]);
    await sql('UPDATE "StudyOwnFile" SET bytes = $1 WHERE key IS NOT NULL', [2 ** 31 - 1]);
    await sql(
      `INSERT INTO "StudyOwnFile" (card_id, file, user_id, name, size, bytes, key)
       SELECT o.card_id, 3 + n, $1, 'large', 1, $2, 'own/' || o.card_id || n FROM "StudyOwnScene" o, generate_series(1, 1) n
        LIMIT 2`,
      [reader.id, Math.ceil((MAX_OWN_FILES_BYTES - 2 ** 31) / 2)],
    );
    expect(await keptHere()).toMatchObject([{ files: { here: 3, all: 20 }, full: true }]);
    expect(await waits()).toBe(0);
    expect((await wanted()).files).toEqual([]);
  });

  it('keeps an uncompressed sound smaller than it came', async () => {
    const id = await keepIt();
    await sendNotes(anki, id, [mined(KNOWN, { SentenceAudio: '[sound:0.wav]' })]);
    await end(anki, id, SIX.slice(1).map(cardOf));
    const wav = Buffer.alloc(44 + 400_000);
    wav.write('RIFF', 0, 'latin1');
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8, 'latin1');
    for (const [at, value, size] of [
      [16, 16, 4],
      [20, 1, 2],
      [22, 2, 2],
      [24, 44_100, 4],
      [28, 176_400, 4],
      [32, 4, 2],
      [34, 16, 2],
    ]) {
      wav.writeUIntLE(value!, at!, size!);
    }
    wav.write('data', 36, 'latin1');
    wav.writeUInt32LE(400_000, 40);
    const files = (await wanted()).files.filter(([, , name]) => name === '0.wav');
    expect((await sendFiles(files.map((one) => [one, wav]))).body).toEqual({ saved: 1, full: false });
    expect(await sql(`SELECT bytes, type FROM "StudyOwnFile" WHERE key IS NOT NULL`)).toEqual([
      { bytes: 44 + 200_000, type: 'audio/wav' },
    ]);
  });

  it('is of its reader, and is read with care', async () => {
    const id = await keepIt();
    const theirs = await linkAnki(other);
    expect(await waits(theirs)).toBe(0);
    expect(await wanted(theirs)).toEqual({ decks: [], files: [] });
    await sendNotes(theirs, id, [mined(KNOWN)]);
    await end(theirs, id, SIX.map(cardOf));
    expect(await waits()).toBe(6);
    expect(await own()).toEqual({});
    for (const wrong of [
      { deck: 'x' },
      { word: 9 },
      { fields: 'x' },
      { samples: [1] },
      { notes: [{}] },
      { files: {} },
    ]) {
      expect((await sendNotes(anki, id, [mined(KNOWN)], wrong)).status).toBe(400);
    }
    expect((await anki.post('/kept/done', { deck: Number(id), gone: ['x'] })).status).toBe(400);
    const strange = { ...mined(KNOWN), fields: [KNOWN.text, 7, null, '<img src="../0.png"><img src="0.png">'] };
    const files = [['../0.png', 20_000], ['0.png', 20_000], ['a\0b', 1], 'x', ['1.png', -1]];
    expect((await sendNotes(anki, id, [strange as never], { files })).status).toBe(204);
    await end(anki, id, SIX.slice(1).map(cardOf));
    expect((await wanted()).files).toMatchObject([[expect.any(Number), 0, '0.png', 20_000, Number(id)]]);
  });
});

it('a reader with settings of their own keeps them', async () => {
  await updateStudySettings(TestDataSource, reader.id, { timeZone: 'America/Bogota', dayStartHour: 2, newPerDay: 15 });
  const before = await loadStudySettings(TestDataSource, reader.id);
  await keepIt();
  expect(await loadStudySettings(TestDataSource, reader.id)).toEqual(before);
});
