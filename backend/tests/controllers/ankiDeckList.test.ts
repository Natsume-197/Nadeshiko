import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnkiDeckRow, AnkiListedCard, AnkiLogRow } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { DAY, dayInAnki, KAO, NOMU, seedWords, TABERU, YABAI } from '../helpers/studyFixtures';
import { lookupOf } from '../services/study/import/files';

const { loadWordAttributionLookup } = vi.hoisted(() => ({ loadWordAttributionLookup: vi.fn() }));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  loadWordAttributionLookup,
}));

import { AppDataSource } from '@config/database';
import { PART_MS } from '@app/services/anki/deck/log';
import {
  type Anki,
  answer,
  app,
  claim,
  done,
  endOfToday,
  linkAnki,
  markOf,
  remove,
  review,
  sendList,
  sendLog,
  site,
  sql,
  sync,
  TODAY,
  who,
} from '../helpers/ankiDeck';

setupTestSuite();
useRawQueriesAgainstTestDb();

let reader: User;
let anki: Anki;
let deck: number;

const lastWeek = () => Math.floor((Date.now() - 10 * DAY) / 1000);
const seen = (id: number, due = TODAY + 5, interval = 30): AnkiDeckRow => [
  id,
  77,
  2,
  2,
  due,
  interval,
  0,
  9,
  1,
  lastWeek(),
  40,
  5,
];
const fresh = (id: number, place: number): AnkiDeckRow => [id, 77, 0, 0, place, 0, 0, 0, 0, null, null, null];
const card = (row: AnkiDeckRow, word: string, more: Partial<AnkiListedCard> = {}): AnkiListedCard => ({
  row,
  note: 1_000 + row[0],
  main: true,
  word,
  reading: '',
  wordId: null,
  ...more,
});
const list = (cards: AnkiListedCard[], more: object = {}) => sendList(anki, deck, cards, more);
const tell = (answers: AnkiLogRow[]) => sendLog(anki, deck, answers);
const entries = (columns: string) =>
  sql(`SELECT ${columns} FROM "AnkiEntry" WHERE deck_id = $1 ORDER BY card_id`, [deck]);

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  const words = [TABERU, NOMU, KAO, YABAI];
  await seedWords(words);
  loadWordAttributionLookup.mockResolvedValue(
    lookupOf(
      words.map(({ id, kanji = [], kana }) => ({ id, text: kanji[0] ?? (kana[0] as string), kana: kana[0] as string })),
    ),
  );
  const { users } = await seedCoreFixtures();
  reader = users.kevin;
  Object.assign(who, { signedIn: reader, others: [users.david], impersonatedBy: undefined });
  anki = await linkAnki(reader);
  await site.put({ name: 'Mining' });
  deck = (await anki.deck()).id;
});

describe('the list of the words of a deck', () => {
  it('finds the word in a field that has more, and shows only the first line of what has none', async () => {
    await sync(anki);
    const sent = [
      card(seen(1), '飲む<br>水を飲む。'),
      card(seen(2), '<div>彼は<b>顔</b>を洗った。</div>', { reading: '<div>かれは かおを</div>' }),
      card(seen(3), '食べる、食う', { reading: 'たべる<br>くう' }),
      card(seen(4), '<div>彼は、来た。</div><div>He came.</div>', { reading: 'カレハ、キタ' }),
    ];
    expect((await list(sent)).status).toBe(204);
    expect(await entries('word, reading, word_id AS id')).toEqual([
      { word: '飲む', reading: 'のむ', id: NOMU.id },
      { word: '顔', reading: 'かお', id: KAO.id },
      { word: '食べる', reading: 'たべる', id: TABERU.id },
      { word: '彼は、来た。', reading: 'かれは、きた', id: null },
    ]);
  });

  it('has the word of each card, as the dictionary has it, and where it stands', async () => {
    await sync(anki);
    const sent = [
      card(seen(1), '<b>食べる</b>', { reading: 'タベル' }),
      card(
        [2, 77, 1, 1, Math.floor(Date.now() / 1000) + 600, 0, 1001, 1, 0, Math.floor(Date.now() / 1000), 1, 5],
        '飲む',
      ),
      card(fresh(3, 12), '顔', { note: 7 }),
      card([4, 77, 0, -1, 12, 0, 0, 0, 0, null, null, null], '顔', { note: 7, main: false }),
      card(seen(5), '彼は顔を洗った。', { reading: 'カレハ' }),
    ];
    expect((await list(sent)).status).toBe(204);

    const found = await entries(
      'card_id::int AS card, note_id::int AS note, main, word, reading, word_id AS id, state, suspended, interval_days AS days, reps, lapses',
    );
    const learnt = { main: true, state: 2, suspended: false, days: 30, reps: 9, lapses: 1 };
    expect(found).toEqual([
      { card: 1, note: 1_001, word: '食べる', reading: 'たべる', id: TABERU.id, ...learnt },
      {
        ...learnt,
        card: 2,
        note: 1_002,
        word: '飲む',
        reading: 'のむ',
        id: NOMU.id,
        state: 1,
        days: 0,
        reps: 1,
        lapses: 0,
      },
      { ...learnt, card: 3, note: 7, word: '顔', reading: 'かお', id: KAO.id, state: 0, days: 0, reps: 0, lapses: 0 },
      {
        card: 4,
        note: 7,
        main: false,
        word: '顔',
        reading: 'かお',
        id: KAO.id,
        state: 0,
        suspended: true,
        days: 0,
        reps: 0,
        lapses: 0,
      },
      // A sentence is no word, and it is in the list all the same.
      { card: 5, note: 1_005, word: '彼は顔を洗った。', reading: 'かれは', id: null, ...learnt },
    ]);
    const [first, second, third] = await entries('due_at AS due');
    // In five days, at any hour of it.
    expect(first.due.getTime()).toBeGreaterThan(endOfToday() + 4 * DAY);
    expect(first.due.getTime()).toBeLessThan(endOfToday() + 5 * DAY);
    expect(Math.abs(second.due.getTime() - Date.now() - 600_000)).toBeLessThan(5_000);
    // A new card has its place in the queue.
    expect(third.due.getTime()).toBe(12_000);
  });

  it('comes in pieces, and each one is all there is between its two ends', async () => {
    await sync(anki);
    const numbers = async () => (await entries('card_id::int AS card')).map((row: { card: number }) => row.card);
    await list([card(seen(1), '食べる'), card(seen(2), '飲む')], { until: 2 });
    await list([card(seen(8), '顔'), card(seen(9), 'やばい')], { after: 2 });
    expect(await numbers()).toEqual([1, 2, 8, 9]);

    // The second card has left the deck, and the word of the first one is another.
    await list([card(seen(1), '飲む')], { until: 2 });
    expect(await numbers()).toEqual([1, 8, 9]);
    expect((await entries('word_id AS id'))[0].id).toBe(NOMU.id);
    await list([], { after: 2 });
    expect(await numbers()).toEqual([1]);
    await list([]);
    expect(await numbers()).toEqual([]);
  });

  it('says how many reviews each day has, so that the next ones go where there are few, as in Anki', async () => {
    const load = async () => (await site.post('session', { have: [] })).body.load;
    const dayIn = (days: number) => Math.floor((Date.now() - 4 * 3_600_000) / DAY) + days;
    await sync(anki);
    // The list comes after the deck.
    expect(await load()).toEqual({ [deck]: [] });
    const paused: AnkiDeckRow = [4, 77, 2, -1, TODAY + 5, 30, 0, 9, 1, lastWeek(), 40, 5];
    await list([
      card(seen(1), '食べる'),
      card(seen(2), '飲む'),
      card(seen(3, TODAY + 9), '顔'),
      card(paused, 'やばい'),
      card(fresh(5, 1), 'やばい'),
    ]);
    const days = (await load())[deck].sort(([a]: [number], [b]: [number]) => a - b);
    expect(days).toEqual([
      [dayIn(5), 2],
      [dayIn(9), 1],
    ]);

    // One that is answered here is in its new day at once.
    const given = await answer(1, 3);
    await review(given);
    const after = new Map<number, number>((await load())[deck]);
    expect(after.get(dayIn(5))).toBe(1 + Number(given.interval === 5));
    expect(after.get(dayIn(given.interval))).toBeGreaterThanOrEqual(1);

    // That Anki gives any of the days.
    await sync(anki, { loadBalancerEnabled: false });
    expect(await load()).toEqual({});
  });

  it('goes with the answers given here, also when Anki does not have them yet', async () => {
    await sync(anki);
    const days = async () => (await entries('interval_days AS days, state'))[0];
    const asInAnki = [card(seen(1, TODAY, 10), '食べる')];
    await list(asInAnki);
    expect(await days()).toEqual({ days: 10, state: 2 });

    const given = await answer(1, 3);
    await review(given);
    expect(await days()).toEqual({ days: given.interval, state: 2 });
    expect(given.interval).toBeGreaterThan(10);
    // The list was read before Anki took it.
    await list(asInAnki);
    expect(await days()).toEqual({ days: given.interval, state: 2 });

    await site.post('undo', { clientId: given.clientId });
    expect(await days()).toEqual({ days: 10, state: 2 });
    await list(asInAnki);
    expect(await days()).toEqual({ days: 10, state: 2 });
  });

  it('knows how firm each card is, and which ones wait for tomorrow', async () => {
    await sync(anki);
    const buried = (id: number, queue: number): AnkiDeckRow => [
      id,
      77,
      2,
      queue,
      TODAY,
      10,
      0,
      4,
      0,
      lastWeek(),
      12,
      5,
    ];
    const sent = [buried(1, -2), buried(3, -3), buried(4, -1), fresh(5, 1), seen(6)];
    await list(sent.map((row) => card(row, '食べる')));

    const found = await entries('stability, difficulty, buried_until AS until, suspended');
    const until = new Date(endOfToday());
    expect(found).toEqual([
      { stability: 12, difficulty: 5, until, suspended: false },
      { stability: 12, difficulty: 5, until, suspended: false },
      { stability: 12, difficulty: 5, until: null, suspended: true },
      { stability: null, difficulty: null, until: null, suspended: false },
      { stability: 40, difficulty: 5, until: null, suspended: false },
    ]);
    // One that is answered here all the same does not wait any more.
    await review(await answer(1, 3));
    const [answered] = await entries('stability, buried_until AS until');
    expect(answered.stability).toBeGreaterThan(12);
    expect(answered.until).toBeNull();
  });

  it('brings what was done on each day with its last piece', async () => {
    await sync(anki);
    const history = [
      dayInAnki(
        20_000,
        [
          ['learning', 3, 5],
          ['young', 1],
          ['young', 3, 3],
          ['mature', 4, 3],
        ],
        { words: 10, met: 3, learned: 1 },
      ),
      dayInAnki(20_001, [['mature', 1]], { ms: 0, learned: -1 }),
      // Only a card taken out of it.
      dayInAnki(20_002, [], { learned: -1 }),
    ];
    const kept = async () => (await sql(`SELECT history FROM "AnkiDeck" WHERE id = $1`, [deck]))[0].history;
    await list([card(seen(1), '食べる')], { until: 1 });
    expect(await kept()).toBeNull();
    await list([card(seen(2), '飲む')], { after: 1, history });
    expect(await kept()).toEqual(history);
    // Another round in which only the first piece has changed leaves it.
    await list([card(seen(1), '顔')], { until: 1 });
    expect(await kept()).toEqual(history);
  });

  it('comes after the cards of the next days, and goes with the deck', async () => {
    expect((await list([card(seen(1), '食べる')])).status).toBe(400);
    await sync(anki);
    expect((await list([card(seen(1), '食べる')])).status).toBe(204);
    const theirs = await linkAnki(who.others[0] as User);
    expect((await theirs.put('/deck/list', { deck, today: TODAY, ends: endOfToday(), cards: [] })).status).toBe(404);
    expect((await list([], { deck: deck + 1 })).status).toBe(404);
    expect(await entries('1')).toHaveLength(1);

    await remove();
    expect(await sql('SELECT 1 FROM "AnkiEntry"')).toEqual([]);
  });

  it.each([
    ['a card twice', { cards: [card(seen(1), '食べる'), card(seen(1), '食べる')] }],
    ['one out of its piece', { cards: [card(seen(9), '食べる')], until: 5 }],
    ['one from before its piece', { cards: [card(seen(5), '食べる')], after: 5 }],
    ['a card without a word', { cards: [{ row: seen(1), note: 1 }] }],
    ['a card without its row', { cards: [{ word: '食べる', note: 1 }] }],
    ['a day in halves', { cards: [], history: [dayInAnki(20_000, []).slice(0, 10)] }],
    ['days that are no numbers', { cards: [], history: [[...'0123456789', ...dayInAnki(20_000, []).slice(10)]] }],
    ['a day with a button missing', { cards: [], history: [dayInAnki(20_000, []).with(10, [1, 2, 3])] }],
    ['a day with an hour that is none', { cards: [], history: [dayInAnki(20_000, []).with(12, [[24, 1, 1]])] }],
    ['a day with half an hour', { cards: [], history: [dayInAnki(20_000, []).with(12, [[9, 1] as never])] }],
    ['no day', { cards: [], today: 'x' }],
    ['a day of another year', { cards: [], ends: Date.UTC(2050, 0) }],
    ['ends that are no numbers', { cards: [], after: 'x' }],
    ['too many cards', { cards: Array.from({ length: 5_001 }, (_, i) => card(fresh(i + 1, i), '食べる')) }],
  ])('refuses %s', async (_name, wrong) => {
    await sync(anki);
    expect((await list([], wrong)).status).toBe(400);
    expect(await entries('1')).toEqual([]);
  });

  it('keeps nothing strange of a word', async () => {
    await sync(anki);
    await list([
      card(seen(1), 'a\0b\uD800c'),
      card(seen(2), '長'.repeat(5_000)),
      card(seen(3), ''),
      card(seen(4), '食べる', { wordId: NOMU.id }),
      card(seen(5), '食べる', { wordId: TABERU.id }),
    ]);
    const found = await entries('word, reading, word_id AS id');
    expect(found[0]).toEqual({ word: 'abc', reading: 'abc', id: null });
    expect(found[1].word).toHaveLength(200);
    expect(found[2]).toEqual({ word: '', reading: '', id: null });
    // The number of a note is a hint, and what it says is what counts.
    expect(found.slice(3).map((row: { id: number }) => row.id)).toEqual([TABERU.id, TABERU.id]);
  });

  it('is still right once Anki has the answers', async () => {
    await sync(anki);
    const given = await answer(1, 3);
    await review(given);
    await list([card(seen(1, TODAY, 10), '食べる')]);
    const [taken] = await claim(anki);
    await done(anki, [{ id: taken?.id, row: 5 }]);
    await sync(anki, { days: [[3], [1]] });
    await list([card(seen(1, TODAY + 33, 33), '食べる')]);
    expect(await entries('interval_days AS days')).toEqual([{ days: 33 }]);
  });
});

describe('the history of a deck', () => {
  const at = Date.UTC(2026, 10, 3, 9);
  const part = Math.floor(at / PART_MS);
  const row = (more: Partial<Record<number, unknown>> = {}) => Object.assign([at, 1, 3, 5, 2, 2_500, 3_000, 1], more);
  const put = (more: object = {}) => anki.put('/deck/log', { deck, part, mark: markOf(1), answers: [row()], ...more });
  const ask = (parts: unknown) => anki.post('/deck/log', { deck, parts });
  const kept = () => sql(`SELECT part, mark, answers FROM "AnkiLog" WHERE deck_id = $1`, [deck]);

  it('comes in parts, and only the ones that are not here', async () => {
    const parts = [
      [part, markOf(1), 1],
      [part - 1, markOf(2), 5],
    ];
    expect((await ask(parts)).body).toEqual({ parts: [part, part - 1] });
    expect((await put()).status).toBe(204);
    expect((await ask(parts)).body).toEqual({ parts: [part - 1] });
    expect(await kept()).toEqual([{ part, mark: markOf(1), answers: 1 }]);

    expect((await ask([])).body).toEqual({ parts: [] });
    expect(await kept()).toEqual([]);
  });

  it('is only of the deck of its reader', async () => {
    const theirs = await linkAnki(who.others[0] as User);
    expect((await theirs.post('/deck/log', { deck, parts: [] })).status).toBe(404);
    const sent = { deck, part, mark: markOf(1), answers: [row()] };
    expect((await theirs.put('/deck/log', sent)).status).toBe(404);
    expect(await kept()).toEqual([]);
  });

  it.each([
    ['a part without its mark', [[1, 'x', 1]]],
    ['a part without its answers', [[1, markOf(1)]]],
    ['a part that is no number', [['1', markOf(1), 1]]],
    [
      'a part twice',
      [
        [1, markOf(1), 1],
        [1, markOf(2), 1],
      ],
    ],
    ['no parts', null],
  ])('does not ask for %s', async (_name, parts) => {
    expect((await ask(parts)).status).toBe(400);
  });

  it.each([
    ['a part that is none', { part: -1 }],
    ['one without a mark', { mark: null }],
    ['half an answer', { answers: [row().slice(0, 7)] }],
    ['an answer of other days', { answers: [row({ 0: at - 30 * DAY })] }],
    ['answers in another order', { answers: [row(), row({ 0: at - 1 })] }],
    ['an answer twice', { answers: [row(), row()] }],
    ['one with words in it', { answers: [row({ 3: 'five' })] }],
    ['too many', { answers: Array.from({ length: 100_001 }, (_, i) => row({ 0: at + i })) }],
  ])('does not take %s', async (_name, wrong) => {
    expect((await put(wrong)).status).toBe(400);
    expect(await kept()).toEqual([]);
  });
});

describe('what is done with the deck', () => {
  const read = async (path: string) => (await request(app).get(`/v1/user/study/${path}`)).body;
  const day = () => Math.floor((Date.now() - 4 * 3_600_000) / DAY);
  const figures = async () => {
    const { points, buttons, hours } = await read('stats?days=30');
    const { counts: cards } = await read('stats/cards');
    const { days, memory, today: done } = await read('stats/history');
    const { summary } = await read('');
    const { answers: latest } = await read('stats/answers');
    const answers = latest.map((one: { key: string; rating: number }) => [one.key, one.rating]);
    return {
      ...{ point: points.at(-1), memory: memory.today, cards, day: days.at(-1), done, today: summary.today },
      ...{ buttons, hours, answers },
    };
  };

  it('here counts at once in the figures, and once', async () => {
    await sync(anki, { days: [[1, '2n', 3]] });
    // They began the day in Anki.
    const morning = dayInAnki(day(), [['young', 3, 3]]);
    const cards = [card(seen(1, TODAY, 10), '食べる'), card(fresh(2, 1), '飲む'), card(seen(3, TODAY, 10), '顔')];
    await list(cards, { history: [morning] });
    const now = new Date();
    const before: AnkiLogRow = [now.getTime() - 9_000, 3, 3, 10, 5, 2_500, 3_000, 1];
    await tell([before]);
    const at = (seconds: number) => ({ reviewedAt: now.getTime() - 5_000 + seconds * 1_000 });
    await review(await answer(1, 3, at(0)), await answer(2, 3, at(1)), await answer(3, 1, at(2)));

    const inAll = {
      point: {
        day: day(),
        answers: { learning: 1, relearning: 0, young: 5, mature: 0 },
        minutes: { learning: 0.05, relearning: 0, young: 0.25, mature: 0 },
      },
      buttons: { learning: [0, 0, 1, 0], young: [1, 0, 4, 0], mature: [0, 0, 0, 0] },
      hours: Array.from({ length: 24 }, (_, hour) => [
        3 * Number(hour === 9) + 3 * Number(hour === now.getUTCHours()),
        3 * Number(hour === 9) + 2 * Number(hour === now.getUTCHours()),
      ]),
      // The last ones first.
      answers: [
        ['anki:3', 1],
        ['anki:2', 3],
        ['anki:1', 3],
        ['anki:3', 3],
      ],
      memory: { young: { asked: 5, remembered: 4 }, mature: { asked: 0, remembered: 0 } },
      // 食べる has more days than before, and the other two are being learned.
      cards: { new: 0, learning: 1, relearning: 1, young: 0, mature: 1, known: 0, paused: 0, buried: 0 },
      day: [day(), 6],
      done: {
        answers: 6,
        seconds: 18,
        again: 1,
        kinds: { learning: 1, relearning: 0, young: 5, mature: 0 },
        right: 0,
      },
      today: { answers: 6, words: 6, seconds: 18 },
    };
    expect(await figures()).toEqual(inAll);

    // Anki takes them, and tells the whole day itself.
    const taken = await claim(anki);
    await done(
      anki,
      taken.map((one) => ({ id: one.id, row: one.at })),
    );
    await sync(anki, { days: [[3]] });
    const learning = (id: number, type = 1): AnkiDeckRow => [
      id,
      77,
      type,
      1,
      Math.floor(Date.now() / 1000) + 600,
      0,
      1,
      1,
      0,
      null,
      1,
      5,
    ];
    const evening = dayInAnki(
      day(),
      [
        ['learning', 3],
        ['young', 1],
        ['young', 3, 4],
      ],
      { met: 1, learned: 1 },
    );
    evening[12] = [...new Set([9, now.getUTCHours()])].map((hour) => [
      hour,
      ...(inAll.hours[hour] as [number, number]),
    ]);
    await list([card(seen(1, TODAY + 30, 30), '食べる'), card(learning(2), '飲む'), card(learning(3, 3), '顔')], {
      history: [evening],
    });
    await tell([before, ...taken.map((one): AnkiLogRow => [one.at, one.card, one.rating, 5, 5, 2_500, 3_000, 1])]);
    expect(await figures()).toEqual(inAll);
  });

  it('stays in the figures when the reader removes it', async () => {
    await sync(anki);
    const kept = await answer(1, 3);
    await review(kept);
    await done(
      anki,
      (await claim(anki)).map(({ id }) => ({ id, row: 1 })),
    );
    await review(await answer(2, 3));
    await remove(true);

    // The one that got to Anki was given. The other one is nowhere.
    expect((await figures()).day).toEqual([day(), 1]);
    await site.put({ name: 'Core' });
    expect((await figures()).day).toEqual([day(), 1]);

    // When they choose it again, Anki tells that day with the same answer in it.
    await site.put({ name: 'Mining' });
    ({ id: deck } = await sync(anki));
    await list([card(seen(1), '食べる')], { history: [dayInAnki(day(), [['young', 3]])] });
    expect((await figures()).day).toEqual([day(), 1]);
  });

  it('shows the card as it is in Anki, when it is one of the next days', async () => {
    await sync(anki, { days: [[1], [2]] });
    await list([card(seen(1, TODAY, 10), '食べる'), card(seen(2), '飲む'), card(seen(9), '顔')]);

    const detail = (id: number) => read(`cards/detail?key=anki:${id}&locale=en`);
    expect(await detail(1)).toMatchObject({
      headword: '食べる',
      meaning: 'to eat',
      drawn: { cards: [{ id: 1, front: 'Card 1', pass: expect.any(String), schedule: { state: 'review' } }] },
    });
    const { drawn } = await detail(2);
    expect(Object.keys(drawn.styles)).toEqual([drawn.cards[0].style]);
    expect(drawn.rules[drawn.cards[0].rules]).toMatchObject({ retention: 0.9 });
    expect(await detail(9)).toMatchObject({ headword: '顔', drawn: null });
    expect((await request(app).get('/v1/user/study/cards/detail?key=anki:77')).status).toBe(404);

    // They are in the deck here that has it, which counts only the ones of its own.
    const { summary } = await read('');
    const [{ id: here }] = summary.decks;
    expect(summary.decks).toMatchObject([{ name: 'Mining', cards: 0, anki: deck }]);
    const { cards, decks } = await read(`cards?deck=${here}`);
    expect(cards.map(({ key }: { key: string }) => key)).toEqual(['anki:1', 'anki:2', 'anki:9']);
    expect(decks).toEqual([{ deck: here, cards: 3 }]);
  });
});
