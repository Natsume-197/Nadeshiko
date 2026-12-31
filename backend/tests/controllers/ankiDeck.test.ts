import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnkiDeckRow, AnkiFileMark } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { DAY, knew, seedDeck, seedTitle, seedWords, TABERU } from '../helpers/studyFixtures';

const { folder } = vi.hoisted(() => ({ folder: { path: '' } }));
vi.mock('@config/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@config/config')>();
  const config = Object.defineProperty({ ...actual.config }, 'USER_DICTIONARIES_DIR', { get: () => folder.path });
  return { ...actual, config };
});

import { AppDataSource } from '@config/database';
import { cleanDecks } from '@app/services/anki/deck/clean';
import { sweepTrash } from '@app/services/anki/deck/files';
import { passFor } from '@app/services/anki/deck/pass';
import { changeStudy } from '@app/services/study/db';
import { saveReviews } from '@app/services/study/reviews';
import { updateStudySettings } from '@app/services/study/settings';
import {
  type Anki,
  answer,
  app,
  claim,
  deckOf,
  done,
  endOfToday,
  type Given,
  linkAnki,
  plan,
  PRESET,
  remove,
  resume,
  review,
  session,
  sha,
  site,
  sql,
  stop,
  STYLE,
  sync,
  view,
  views,
  who,
} from '../helpers/ankiDeck';

setupTestSuite();
useRawQueriesAgainstTestDb();

const PNG = Buffer.from('\x89PNG\r\n\x1a\n-picture', 'latin1');

let reader: User;
let other: User;

const fileOf = (name: string, pass: string | null, headers: Record<string, string> = {}) =>
  request(app)
    .post('/internal/anki/file')
    .set(headers)
    .send({ name, pass })
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
/** The files that are in the private store. */
const stored = () =>
  readdirSync(folder.path, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;

const bodyOfFiles = (deck: number, files: Array<[name: string, bytes: Buffer, modified?: number]>) =>
  Buffer.concat([
    Buffer.from(
      `${JSON.stringify({ deck, files: files.map(([name, bytes, modified = 1]) => [name, bytes.length, modified]) })}\n`,
    ),
    ...files.map(([, bytes]) => bytes),
  ]);
const sendFiles = (anki: Anki, body: Buffer) =>
  anki.post('/deck/files').set('Content-Type', 'application/octet-stream').send(body);

let anki: Anki;

beforeAll(() => {
  folder.path = mkdtempSync(join(tmpdir(), 'anki-deck-'));
});
afterAll(() => rmSync(folder.path, { recursive: true }));

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  const { users } = await seedCoreFixtures();
  reader = users.kevin;
  other = users.david;
  Object.assign(who, { signedIn: reader, others: [other] });
  anki = await linkAnki(reader);
});

describe('choosing a deck', () => {
  it('waits for Anki to bring it, and is one of the ones it has', async () => {
    expect((await site.get()).body).toEqual({
      decks: [],
      kept: [],
      names: ['Core', 'Mining'],
      main: null,
      needsFsrs: false,
    });
    expect(await anki.decks()).toEqual([]);
    expect((await site.put({ name: 'Nope' })).status).toBe(400);

    const { body } = await site.put({ name: 'Mining' });
    expect(body.decks).toMatchObject([{ name: 'Mining', status: 'asked', sentAt: null, waiting: 0, until: null }]);
    expect(await anki.deck()).toEqual({
      id: expect.any(Number),
      name: 'Mining',
      ankiId: null,
      status: 'asked',
      answers: 0,
      turnOnFsrs: true,
    });
    expect((await session()).cards).toEqual([]);
    // Once it has come, FSRS is Anki's business again: the reader may turn it off there.
    await sync(anki);
    expect(await anki.deck()).toMatchObject({ status: 'ready', turnOnFsrs: false });
  });

  it('offers first the one they review most, in the Anki that was here last', async () => {
    const laptop = await linkAnki(reader, ['Mining', 'Kanji'], { main: 'Kanji', fsrs: false });
    await sql(`UPDATE "AnkiLink" SET seen_at = now() + interval '1 minute' WHERE id = $1`, [laptop.id]);
    expect((await site.get()).body).toMatchObject({
      names: ['Mining', 'Kanji', 'Core'],
      main: 'Kanji',
      needsFsrs: true,
    });
  });

  it('says where their words are too, unless they have said it already', async () => {
    const decks = ['My_deck::"N5"', 'Core', 'Kanji'];
    await linkAnki(reader, decks);
    const query = async () =>
      (await sql('SELECT decks_query FROM "AnkiSyncConfig"')).map((row: { decks_query: string }) => row.decks_query);
    await site.put({ name: decks[0] });
    expect(await query()).toEqual([String.raw`deck:"My\_deck::\"N5\"" -is:new -is:suspended`]);
    await site.put({ name: 'Core' });
    const both = String.raw`(deck:"My\_deck::\"N5\"" OR deck:"Core") -is:new -is:suspended`;
    expect(await query()).toEqual([both]);
    await remove();
    expect(await query()).toEqual(['deck:"Core" -is:new -is:suspended']);
    await sql(`UPDATE "AnkiSyncConfig" SET decks_query = 'deck:Core tag:mine'`);
    await site.put({ name: 'Kanji' });
    expect(await query()).toEqual(['deck:Core tag:mine']);
  });

  it('is undone without losing answers unasked', async () => {
    await site.put({ name: 'Mining' });
    const { id } = await sync(anki);
    await review(await answer(1, 3));
    expect((await remove()).status).toBe(409);
    expect((await view()).name).toBe('Mining');

    expect((await remove(true)).status).toBe(200);
    expect(await claim(anki)).toEqual([]);
    // What was still coming of it goes nowhere.
    expect((await anki.put('/deck', { deck: id, ...deckOf({}).snapshot })).status).toBe(404);
    expect(await views()).toEqual([]);
  });

  it('is for the reader of the page only', async () => {
    await site.put({ reader: reader.id, name: 'Mining' });
    // They signed in with another account in the same browser, and this page was still open.
    who.signedIn = other;
    await linkAnki(other);
    await site.put({ name: 'Core' });
    const mine = { reader: reader.id };
    const reviews = [await answer(1, 3)];
    const statuses = await Promise.all([
      site.put({ ...mine, name: 'Mining' }),
      site.patch({ ...mine, deck: 1 }),
      site.post('keep', { ...mine, deck: 1 }),
      site.post('session', { ...mine, have: [] }),
      site.post('reviews', { ...mine, reviews }),
      site.post('undo', { ...mine, clientId: randomUUID() }),
      site.post('done', mine),
    ]);
    expect(statuses.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403, 403, 403]);
    expect(await view()).toMatchObject({ name: 'Core', status: 'asked' });
  });

  it('goes on from where it was after it stopped', async () => {
    await site.put({ name: 'Mining' });
    await sync(anki);
    await stop();
    expect(await view()).toMatchObject({ status: 'paused', until: null });
    expect((await session()).cards).toEqual([]);
    // A delivery that was on its way does not start it again.
    await sync(anki);
    expect((await view()).status).toBe('paused');
    expect((await resume()).body.decks[0]).toMatchObject({ status: 'ready', counts: { due: 2 } });
  });
});

describe('a deck that comes', () => {
  beforeEach(async () => {
    await site.put({ name: 'Mining' });
  });

  it('says of which kind the cards are that come after these', async () => {
    await sync(anki, { days: [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, '15n']] });
    expect(await session()).toMatchObject({ more: 3, moreByKind: { fresh: 1, learning: 0, reviews: 2 } });
    expect(await session([1, 2])).toMatchObject({ more: 1, moreByKind: { fresh: 1, learning: 0, reviews: 0 } });
  });

  it('is reviewed here as Anki drew it and in its order', async () => {
    expect(await sync(anki)).toMatchObject({ status: 204, missing: { cards: [1, 2, 3, 4], files: [] } });
    const { ready, cards, more, counts, rules, settings, styles } = await session();
    expect(ready).toBe(true);
    expect(cards.map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(cards[0]).toMatchObject({
      front: 'Card 1',
      back: 'Card 1<hr>[anki:play:a:0]',
      bodyClass: 'card card1',
      sounds: { front: [], back: ['1.mp3'] },
      rules: 0,
      schedule: { state: 'review', stability: 12, difficulty: 5, intervalDays: 10, reps: 4 },
    });
    expect(styles).toEqual({ [sha(STYLE)]: STYLE });
    expect({ more, counts }).toEqual({ more: 0, counts: { due: 2, learning: 0, fresh: 1, later: 0, done: 0 } });
    // They only use two in Anki.
    expect(settings.options.buttons).toBe(2);
    expect(rules).toEqual([
      expect.objectContaining({
        learningSteps: [1, 10],
        timeZone: 'UTC',
        dayStartHour: 4,
        asAnki: true,
        autoplay: true,
      }),
    ]);
    expect(cards[0]?.pass).toMatch(/^[\w.-]+$/);

    // The second list is of the day that begins when the one of today ends.
    const until = new Date(endOfToday()).toISOString().slice(0, 10);
    expect(await view()).toMatchObject({ status: 'ready', problems: {}, until, minutes: 1 });
    expect((await session([1, 3])).cards.map(({ id }) => id)).toEqual([2]);
  });

  it('says what tomorrow brings, with what is left of today', async () => {
    await sync(anki, {
      days: [
        [1, 2, '3n'],
        [4, '5n', '6n'],
      ],
    });
    // The new one of today takes the place of one of tomorrow's.
    expect((await view()).tomorrow).toEqual({ due: 3, fresh: 2 });

    await review(await answer(1, 3), await answer(2, 1), await answer(3, 4));
    // Of the one that was failed, a step that was not finished.
    expect(await view()).toMatchObject({ counts: { due: 0, fresh: 0, later: 1 }, tomorrow: { due: 2, fresh: 2 } });

    // Anki has not told of that day yet.
    await sync(anki, { days: [[1, 2, '3n']] });
    expect((await view()).tomorrow).toBeNull();
    await stop();
    expect((await view()).tomorrow).toBeNull();
  });

  it('is in what waits today for the whole site', async () => {
    const waiting = async () => (await request(app).get('/v1/user/study/waiting')).body.waiting;
    expect(await waiting()).toEqual({ minutes: 0, due: 0, fresh: 0, picture: null });
    await sync(anki, { days: [[1, 2, '3n']] });
    expect(await waiting()).toEqual({ minutes: (await view()).minutes, due: 2, fresh: 1, picture: null });

    await seedWords([TABERU]);
    await saveReviews(TestDataSource, reader.id, [knew(TABERU, Date.now() - 9 * DAY)]);
    await sql(`UPDATE "StudyCard" SET state = 2, due_at = now() - interval '1 hour'`);
    expect(await waiting()).toMatchObject({ due: 3, fresh: 1 });
  });

  it('counts there the ones that come back in a few minutes, as the start page does', async () => {
    await sync(anki, { days: [[1, 2, '3n']] });
    await review(await answer(1, 3), await answer(2, 1), await answer(3, 4));
    expect(await view()).toMatchObject({ counts: { due: 0, fresh: 0, later: 1 }, minutes: 1 });
    const { waiting } = (await request(app).get('/v1/user/study/waiting')).body;
    expect(waiting).toEqual({ minutes: 1, due: 1, fresh: 0, picture: null });
  });

  it('brings only what changed the next time', async () => {
    await sync(anki);
    const card = await answer(1, 3);
    await review(card);
    const { missing } = await sync(anki, { text: (id) => (id === 3 ? 'New text' : `Card ${id}`) });
    expect(missing).toEqual({ cards: [3], styles: [], files: [] });
    expect((await session()).cards.map(({ front }) => front)).toEqual(['Card 2', 'New text']);

    // Another style is another look for all of them, and the old one is not needed any more.
    expect((await sync(anki, { css: '.card { color: blue }' })).missing.cards).toHaveLength(4);
    expect((await session()).styles).toEqual({ [sha('.card { color: blue }')]: '.card { color: blue }' });
    expect(await sql('SELECT count(*)::int AS styles FROM "AnkiStyle"')).toEqual([{ styles: 1 }]);
  });

  it('is the one before until the new one is complete', async () => {
    const { id } = await sync(anki);
    const next = deckOf({ days: [[5, 6], [1]] });
    expect((await plan(anki, id, next)).cards).toEqual([5, 6]);
    const [five, six] = next.cards;
    await anki.put('/deck/cards', { deck: id, styles: [], cards: [five] });
    expect((await session()).cards.map((card) => card.id)).toEqual([1, 2, 3]);
    expect((await anki.put('/deck', { deck: id, ...next.snapshot })).status).toBe(400);
    expect((await session()).cards.map((card) => card.id)).toEqual([1, 2, 3]);

    await anki.put('/deck/cards', { deck: id, styles: [], cards: [six] });
    expect((await anki.put('/deck', { deck: id, ...next.snapshot })).status).toBe(204);
    expect((await session()).cards.map((card) => card.id)).toEqual([5, 6]);
    expect(await sql('SELECT card_id::int AS id FROM "AnkiCard" ORDER BY card_id')).toEqual([
      { id: 1 },
      { id: 5 },
      { id: 6 },
    ]);
  });

  it('does not keep cards packed with a style that another computer is deleting', async () => {
    const { id } = await sync(anki);
    const { styles, cards } = deckOf({ days: [[5, 6]], css: '.card { color: blue }' });
    await anki.put('/deck/cards', { deck: id, styles, cards: cards.slice(0, 1) });
    // The snapshot of the other computer, in the middle of this delivery.
    let sending: Promise<{ status: number }> | undefined;
    await changeStudy(TestDataSource, reader.id, async (db) => {
      sending = anki.put('/deck/cards', { deck: id, styles: [], cards: cards.slice(1) }).then((answer) => answer);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await db.query('DELETE FROM "AnkiCard" WHERE card_id = 5');
      await db.query('DELETE FROM "AnkiStyle" WHERE hash = $1', [styles[0]?.hash]);
    });
    expect((await sending)?.status).toBe(400);
    expect(await sql('SELECT 1 FROM "AnkiCard" WHERE card_id = 6')).toEqual([]);
  });

  it('goes on for days without another one, and the ones that are skipped do not pile up', async () => {
    // Two new cards a day. The next lists have them again, but not as new: it is what Anki does if they go well.
    const days: Given['days'] = [
      [1, 2, 3, '11n', '12n'],
      [4, '13n', '14n', '11n', '12n'],
      [5, '15n', '13n'],
    ];
    const today = async (more: Given = {}) => {
      await sync(anki, { days, daysAgo: 2, ...more });
      return (await session()).cards.map(({ id }) => id);
    };
    expect(await today()).toEqual([1, 2, 3, 4, 5, 11, 12]);
    expect((await view()).counts).toEqual({ due: 5, learning: 0, fresh: 2, later: 0, done: 0 });
    // As in Anki, the reviews go before the new cards, unless the reader wants these apart.
    expect(await today({ reviewLimit: 4 })).toEqual([1, 2, 3, 4]);
    expect(await today({ reviewLimit: 4, newCardsIgnoreReviewLimit: true })).toEqual([1, 2, 3, 4, 11, 12]);
  });

  it('says which cards need something that only Anki has', async () => {
    await sync(anki, { text: (id) => (id < 3 ? '[[type:Reading]]' : '<img src="https://example.com/a.png">') });
    expect((await view()).problems).toEqual({ cards: { typing: 2, remote: 2 } });
  });

  it('may not be possible to review here, until it is set right in Anki', async () => {
    const { id } = await sync(anki);
    expect((await anki.put('/deck', { deck: id, blocked: 'fsrs' })).status).toBe(204);
    expect(await view()).toMatchObject({ status: 'blocked', problems: { blocked: 'fsrs' }, counts: { due: 0 } });
    expect((await session()).cards).toEqual([]);
    await sync(anki);
    expect(await view()).toMatchObject({ status: 'ready', problems: {} });
  });

  it('is missing only when the Anki that had it says so', async () => {
    const laptop = await linkAnki(reader);
    const { id } = await laptop.deck();
    // Neither has sent it, and the other one may have it.
    await laptop.put('/deck', { deck: id, blocked: 'missing' });
    expect((await view()).status).toBe('asked');
    await sync(anki);
    await laptop.put('/deck', { deck: id, blocked: 'missing' });
    expect((await view()).status).toBe('ready');
    await anki.put('/deck', { deck: id, blocked: 'missing' });
    expect((await view()).status).toBe('blocked');
    // To choose it again is to look for it again.
    expect((await site.put({ name: 'Mining' })).body.decks).toMatchObject([{ status: 'asked', problems: {} }]);
    expect(await anki.deck()).toMatchObject({ id, ankiId: null });
  });

  it('has the clock of its computer and the rules of each subdeck', async () => {
    const { id } = await anki.deck();
    const deck = deckOf({ days: [[1, 2]] });
    await anki.put('/deck/cards', { deck: id, styles: deck.styles, cards: deck.cards });
    const [first, second] = deck.snapshot.cards;
    const snapshot = {
      ...deck.snapshot,
      utcOffset: 540,
      decks: [
        { id: 77, preset: PRESET, retention: null },
        { id: 78, preset: PRESET, retention: 80 },
        { id: 79, preset: PRESET, retention: null },
      ],
      cards: [first, second!.with(1, 78)],
      ratings: [20, 1, 200, 0],
    };
    expect((await anki.put('/deck', { deck: id, ...snapshot })).status).toBe(204);
    const { cards, rules, settings } = await session();
    expect(rules.map(({ retention, timeZone }) => [retention, timeZone])).toEqual([
      [0.9, 'Etc/GMT-9'],
      [0.8, 'Etc/GMT-9'],
    ]);
    expect(cards.map((card) => card.rules)).toEqual([0, 1]);
    expect(settings.options.buttons).toBe(4);

    // Until they choose others, and nothing else that they set is a choice of these.
    await updateStudySettings(TestDataSource, reader.id, { newPerDay: 5 });
    expect((await session()).settings).toMatchObject({ newPerDay: 5, options: { buttons: 4 } });
    await updateStudySettings(TestDataSource, reader.id, { options: { buttons: 2 } });
    expect((await session()).settings.options.buttons).toBe(2);
  });
});

describe('odd cards', () => {
  it('do not stop the rest, nor make their answers old', async () => {
    await site.put({ name: 'Mining' });
    const { id } = await anki.deck();
    const deck = deckOf({ days: [[1, 2, 3]] });
    await anki.put('/deck/cards', { deck: id, styles: deck.styles, cards: deck.cards });
    const [first, second, third] = deck.snapshot.cards as [AnkiDeckRow, AnkiDeckRow, AnkiDeckRow];
    const inTwoHours = Math.floor(Date.now() / 1000) + 7_200;
    // A date that no calendar has, a last answer from a computer with its clock ahead, and a memory out of all measure.
    const cards = [first.with(4, 999_999_999), second.with(9, inTwoHours), third.with(10, 1e12).with(11, 400)];
    expect((await anki.put('/deck', { deck: id, ...deck.snapshot, cards })).status).toBe(204);

    expect((await session()).cards.map((card) => card.id)).toEqual([1, 2, 3]);
    for (const card of [1, 2, 3]) {
      const given = await answer(card, 3);
      expect(await review(given)).toMatchObject([
        { status: 'saved', schedule: { intervalDays: given.interval, reps: 5 } },
      ]);
    }
    expect((await view()).counts).toEqual({ due: 0, learning: 0, fresh: 0, later: 0, done: 3 });
  });
});

describe('answers given here', () => {
  beforeEach(async () => {
    await site.put({ name: 'Mining' });
    await sync(anki);
  });

  it('count at once, once, and go to Anki with their date and what the reader was told', async () => {
    const first = await answer(1, 3);
    const [saved] = await review(first);
    expect(saved).toEqual({
      clientId: first.clientId,
      card: 1,
      status: 'saved',
      schedule: expect.objectContaining({ state: 'review', intervalDays: first.interval, reps: 5 }),
    });
    expect(await review({ ...first, rating: 1 })).toEqual([{ ...saved, status: 'duplicate' }]);
    expect(await view()).toMatchObject({ waiting: 1, counts: { due: 1, fresh: 1, done: 1 } });
    expect((await anki.deck()).answers).toBe(1);

    expect(await claim(anki)).toEqual([
      {
        id: first.clientId,
        card: 1,
        at: first.reviewedAt,
        rating: 3,
        interval: first.interval,
        steps: false,
        ms: 3000,
      },
    ]);
    expect(await claim(anki)).toEqual([]);
    const written = [{ id: first.clientId, row: first.reviewedAt }];
    expect((await done(anki, written)).status).toBe(204);
    expect((await done(anki, [{ id: first.clientId, refused: 'gone' }])).status).toBe(204);
    expect(await view()).toMatchObject({ waiting: 0, refused: 0, counts: { due: 1, done: 1 } });
  });

  it('bring the start page as it is after them, and after taking one back, when the page asks', async () => {
    const first = await answer(1, 3);
    const home = async () => (await request(app).get('/v1/user/study?home=1')).body;
    for (const [path, body, done] of [
      ['reviews', { reviews: [first] }, 1],
      ['undo', { clientId: first.clientId }, 0],
    ] as const) {
      expect((await site.post(path, body)).body).not.toHaveProperty('home');
      const saved = await site.post(path, { ...body, home: true });
      expect(saved.status).toBe(200);
      expect(saved.body.home).toEqual(await home());
      expect(saved.body.home).toMatchObject({
        summary: { today: { answers: done } },
        anki: { decks: [{ name: 'Mining', counts: { done } }] },
      });
    }
  });

  it('stay when the snapshot that follows does not have them, and are not counted twice when it has', async () => {
    const first = await answer(1, 3, { interval: 30 });
    await review(first);
    await sync(anki);
    expect((await session()).cards.map(({ id }) => id)).toEqual([2, 3]);

    await claim(anki);
    await done(anki, [{ id: first.clientId, row: first.reviewedAt }]);
    expect((await session()).cards.map(({ id }) => id)).toEqual([2, 3]);
    // Now Anki knows of it, and the card is where Anki says.
    await sync(anki, { lastReview: Math.floor(first.reviewedAt / 1000) });
    const [card] = (await session()).cards;
    expect(card).toMatchObject({ id: 1, schedule: { reps: 4, intervalDays: 10 } });
  });

  it('are still done when another computer, which does not have them yet, sends its deck', async () => {
    const first = await answer(1, 3);
    await review(first);
    await claim(anki);
    await done(anki, [{ id: first.clientId, row: first.reviewedAt }]);
    const ids = async () => (await session()).cards.map(({ id }) => id);
    const laptop = await linkAnki(reader);
    for (let turn = 0; turn < 2; turn += 1) {
      await sync(laptop);
      expect(await ids()).toEqual([2, 3]);
    }
    // The one that wrote it can take it back, and then it is for today again.
    await sync(anki);
    expect(await ids()).toEqual([1, 2, 3]);
  });

  it('of a card in its steps bring it back in minutes', async () => {
    const again = await answer(1, 1);
    expect(again.interval).toBe(-600);
    const [saved] = await review(again);
    expect(saved.schedule).toMatchObject({ state: 'relearning', dueAt: again.reviewedAt + 600_000, lapses: 1 });
    const next = await session();
    expect(next.cards.map(({ id }) => id)).toEqual([2, 3, 1]);
    expect(next.counts).toEqual({ due: 1, learning: 0, fresh: 1, later: 1, done: 1 });
    expect(await claim(anki)).toMatchObject([{ interval: -600, steps: true }]);
  });

  it('can be taken back while no Anki has come for them', async () => {
    const first = await answer(1, 3);
    await review(first);
    const undone = { undone: { card: 1, schedule: expect.objectContaining({ reps: 4, intervalDays: 10 }) } };
    expect((await site.post('undo', { clientId: first.clientId })).body).toEqual(undone);
    // The answer to it can get lost, and the one to the review too.
    expect((await site.post('undo', { clientId: first.clientId })).body).toEqual(undone);
    expect(await review(first)).toMatchObject([{ status: 'duplicate', schedule: { reps: 4 } }]);
    expect(await view()).toMatchObject({ waiting: 0, counts: { due: 2, done: 0 } });
    expect(await claim(anki)).toEqual([]);

    const second = await answer(1, 3);
    await review(second);
    expect(await claim(anki)).toHaveLength(1);
    expect((await site.post('undo', { clientId: second.clientId })).status).toBe(409);
    expect((await site.post('undo', { clientId: randomUUID() })).body).toEqual({ undone: null });
  });

  it('go together when the reader stops, and not while they are at it', async () => {
    const delivery = async (all = false) => (await anki.post('/deck/answers/claim', { all })).body;
    expect(await delivery()).toEqual({ answers: [], wait: null });
    await review(await answer(1, 3));
    await sql(`UPDATE "AnkiReview" SET created_at = now() - interval '10 minutes'`);
    const last = await answer(3, 3);
    await review(last);
    expect(await delivery()).toEqual({ answers: [], wait: 30 });
    // Taking one back is still being at it.
    await site.post('undo', { clientId: last.clientId });
    expect(await delivery()).toEqual({ answers: [], wait: 30 });

    // They leave the page.
    expect((await site.post('done')).status).toBe(204);
    expect(await delivery()).toMatchObject({ answers: [{ card: 1 }], wait: null });
    // They come back to it a minute later, and then only close the laptop.
    await sql(`UPDATE "AnkiDeck" SET done_at = done_at - interval '1 minute'`);
    await review(await answer(3, 1));
    expect(await delivery()).toEqual({ answers: [], wait: 30 });
    await sql(`UPDATE "AnkiReview" SET created_at = created_at - interval '31 seconds'`);
    expect(await delivery()).toMatchObject({ answers: [{ card: 3, rating: 1 }], wait: null });

    // The last one, sent by a page that is closing.
    const { status } = await site.post('reviews', { reviews: [await answer(1, 3)], done: true });
    expect([status, await delivery()]).toMatchObject([200, { answers: [{ card: 1 }], wait: null }]);
  });

  it('do not wait when the reader asks for them, and are offered again if nobody says what became of them', async () => {
    const first = await answer(1, 3);
    await review(first);
    expect(await claim(anki)).toHaveLength(1);

    const laptop = await linkAnki(reader);
    expect(await claim(laptop)).toEqual([]);
    await sql(`UPDATE "AnkiReview" SET claimed_at = now() - interval '11 minutes'`);
    expect(await claim(laptop)).toMatchObject([{ id: first.clientId }]);
    // The first one was only slow. One of them says it, and that is enough.
    await done(anki, [{ id: first.clientId, row: 111 }]);
    await done(laptop, [{ id: first.clientId, row: 222 }]);
    expect(await sql('SELECT row_id::int AS row FROM "AnkiReview"')).toEqual([{ row: 111 }]);
  });

  it('are not for an Anki of another profile, which does not have the cards', async () => {
    const first = await answer(1, 3);
    await review(first);
    const work = await linkAnki(reader, ['Core']);
    expect(await claim(work)).toEqual([]);
    // Without the other one, it may be the same deck with another name.
    await sql('DELETE FROM "AnkiLink" WHERE id = $1', [anki.id]);
    expect(await claim(work)).toMatchObject([{ id: first.clientId }]);
  });

  it('are not lost because a computer that is behind does not have the card yet', async () => {
    const first = await answer(1, 3);
    await review(first);
    const laptop = await linkAnki(reader);
    expect(await claim(laptop)).toHaveLength(1);
    expect((await done(laptop, [{ id: first.clientId, refused: 'gone' }])).status).toBe(204);
    expect(await view()).toMatchObject({ waiting: 1, refused: 0 });
    await sql(`UPDATE "AnkiReview" SET claimed_at = now() - interval '11 minutes'`);
    expect(await claim(anki)).toMatchObject([{ id: first.clientId }]);
  });

  it('older than what Anki has of the card do not move it, and get there all the same', async () => {
    await sync(anki, { lastReview: Math.floor(Date.now() / 1000) });
    const old = await answer(1, 1, { reviewedAt: Date.now() - DAY });
    expect(await review(old)).toMatchObject([{ status: 'saved', schedule: { state: 'review', reps: 4 } }]);
    expect(await claim(anki)).toMatchObject([{ id: old.clientId, at: old.reviewedAt }]);
  });

  it('to a card that has left the deck are kept, and Anki may say that it is gone', async () => {
    const late = await answer(1, 3);
    await sync(anki, { days: [[3], [4]] });
    expect(await review(late)).toEqual([{ clientId: late.clientId, card: 1, status: 'saved', schedule: null }]);
    await claim(anki);
    await done(anki, [{ id: late.clientId, refused: 'gone' }]);
    expect(await view()).toMatchObject({ waiting: 0, refused: 1 });
    expect(await claim(anki)).toEqual([]);
  });

  it('go nowhere without a deck', async () => {
    const late = await answer(1, 3);
    await remove();
    expect(await review(late)).toEqual([{ clientId: late.clientId, card: 1, status: 'unknown', schedule: null }]);
  });

  it('from a clock that is ahead are of now', async () => {
    await review(await answer(1, 3, { reviewedAt: Date.now() + 30 * DAY }));
    const [{ at }] = await claim(anki);
    expect(at).toBeLessThanOrEqual(Date.now());
  });

  it.each([
    { rating: 5 },
    { interval: 0 },
    { interval: 40_000 },
    { interval: 1.5 },
    { card: -1 },
    { clientId: 'x' },
    { reviewedAt: 5 },
  ])('are not taken if they make no sense: %o', async (wrong) => {
    const good = await answer(1, 3);
    expect((await site.post('reviews', { reviews: [{ ...good, ...wrong }] })).status).toBe(400);
  });
});

describe('the files of a deck', () => {
  let deck: number;
  let pass: string;

  beforeEach(async () => {
    await site.put({ name: 'Mining' });
    ({ id: deck } = await sync(anki));
    pass = passFor(deck);
  });

  it('open with the pass of the session, by the name that Anki gives them', async () => {
    const files: AnkiFileMark[] = [
      ['猫 1.png', PNG.length, 5],
      ['が.mp3'.normalize('NFD'), 4, 5],
    ];
    expect((await plan(anki, deck, deckOf({ files }))).files).toEqual(['猫 1.png', 'が.mp3'.normalize('NFC')]);
    const body = bodyOfFiles(deck, [
      ['猫 1.png', PNG, 5],
      ['が.mp3'.normalize('NFD'), Buffer.from('ID3!'), 5],
    ]);
    expect((await sendFiles(anki, body)).status).toBe(204);
    expect((await plan(anki, deck, deckOf({ files }))).files).toEqual([]);

    const opened = await fileOf('猫 1.png', (await session()).cards[0]!.pass);
    expect([opened.status, opened.body]).toEqual([200, PNG]);
    // Here it is no picture yet: whoever asked says what it is.
    expect(opened.headers).toMatchObject({ 'content-type': 'application/octet-stream', 'x-file-type': 'image/png' });
    for (const form of ['NFC', 'NFD']) expect((await fileOf('が.mp3'.normalize(form), pass)).status).toBe(200);
    expect((await fileOf('猫 1.png', pass, { Range: 'bytes=1-3' })).body.toString()).toBe('PNG');
    expect((await fileOf('猫 1.png', pass, { Range: 'bytes=-7' })).body.toString()).toBe('picture');
    expect((await fileOf('猫 1.png', pass, { Range: 'bytes=900-' })).status).toBe(416);
    expect((await fileOf('猫 1.png', pass, { 'If-None-Match': String(opened.headers.etag) })).status).toBe(304);
  });

  it('open nothing else', async () => {
    await sendFiles(anki, bodyOfFiles(deck, [['a.png', PNG]]));
    who.signedIn = other;
    const theirs = await linkAnki(other);
    await site.put({ name: 'Mining' });
    const { id } = await theirs.deck();
    await sendFiles(theirs, bodyOfFiles(id, [['b.png', PNG]]));

    expect((await fileOf('b.png', passFor(id))).status).toBe(200);
    expect((await fileOf('b.png', pass)).status).toBe(404);
    for (const name of ['../a.png', '..', 'x/a.png', 'x\\a.png', 'a.png\0', 'A.png', '', 'a.png ']) {
      expect((await fileOf(name, pass)).status, name).toBe(404);
    }
    for (const wrong of [null, '', `${pass}x`, passFor(deck, Date.now() - 9 * DAY)]) {
      expect((await fileOf('a.png', wrong)).status, String(wrong)).toBe(404);
    }
    // Nor does the add-on of one put anything in the deck of the other.
    expect((await sendFiles(theirs, bodyOfFiles(deck, [['c.png', PNG]]))).status).toBe(404);
    expect((await theirs.put('/deck/cards', { deck, styles: [], cards: [] })).status).toBe(404);
    expect((await theirs.post('/deck/plan', { deck, cards: [], styles: [], files: [] })).status).toBe(404);
  });

  it('give their place to a new one of the same name', async () => {
    const before = stored();
    await sendFiles(anki, bodyOfFiles(deck, [['a.png', PNG]]));
    await sendFiles(anki, bodyOfFiles(deck, [['a.png', Buffer.from('other'), 2]]));
    expect((await fileOf('a.png', pass)).body.toString()).toBe('other');
    await sweepTrash(TestDataSource);
    expect(stored() - before).toBe(1);
  });

  it('of the scenes of the site are not sent: they come from where everybody’s are', async () => {
    const { segments } = await seedTitle(['猫がいる。']);
    const { publicId, hashedId } = segments[0]!;
    const files: AnkiFileMark[] = [
      [`${publicId}.webp`, 9, 1],
      [`${publicId}.mp3`, 9, 1],
      ['notascene123.mp3', 9, 1],
    ];
    // Since Anki 26 it writes the names in lower case.
    const lower = files.map(([name, ...rest]): AnkiFileMark => [name.toLowerCase(), ...rest]);
    for (const names of [files, lower]) {
      expect((await plan(anki, deck, deckOf({ files: names }))).files).toEqual(['notascene123.mp3']);
      const { status, headers } = await fileOf(names[1]![0], pass);
      expect([status, headers.location]).toEqual([
        302,
        expect.stringMatching(new RegExp(`^https://.*/${hashedId}\\.mp3$`)),
      ]);
    }
    expect((await fileOf('notascene123.mp3', pass)).status).toBe(404);
  });

  it('that do not fit stay out, the last ones first, and the reader is told', async () => {
    const files: AnkiFileMark[] = [
      ['huge.mp4', 10_000_001, 1],
      ['../x.png', 10, 1],
      ...Array.from({ length: 201 }, (_, i): AnkiFileMark => [`${i}.mp3`, 10_000_000, 1]),
      ['empty.png', 0, 1],
    ];
    const missing = await plan(anki, deck, deckOf({ files }));
    expect(missing.files).toEqual(files.slice(2, 202).map(([name]) => name));
    expect((await view()).problems).toEqual({ files: 3 });
    // A snapshot keeps it, and the next plan says it anew.
    await anki.put('/deck', { deck, ...deckOf({}).snapshot });
    expect((await view()).problems).toEqual({ files: 3 });
    await plan(anki, deck, deckOf({}));
    expect((await view()).problems).toEqual({});
  });

  it('are so many at most, in all and in a day', async () => {
    const many = Array.from({ length: 100_001 }, (_, i): AnkiFileMark => [`${i}`, 1, 1]);
    expect((await plan(anki, deck, deckOf({ files: many }))).files).toHaveLength(100_000);
    expect((await view()).problems).toEqual({ files: 1 });

    for (let sent = 0; sent < 2_000; sent += 10) {
      await Promise.all(Array.from({ length: 10 }, () => sendFiles(anki, Buffer.from('{}'))));
    }
    const { status, headers } = await sendFiles(anki, bodyOfFiles(deck, [['a.png', PNG]]));
    expect([status, Number(headers['retry-after'])]).toEqual([429, expect.closeTo(86_400, -2)]);
    // Everything else goes on.
    expect((await anki.post('/deck/answers/claim')).status).toBe(200);
  });

  it('come in few requests at a time: each one is in memory until it ends', async () => {
    const slow = Array.from({ length: 16 }, () => {
      const sending = anki
        .post('/deck/files')
        .set({ 'Content-Type': 'application/octet-stream', 'Content-Length': '99' });
      sending.on('error', () => {}).write('{');
      return sending;
    });
    const send = () => sendFiles(anki, bodyOfFiles(deck, [['a.png', PNG]]));
    await vi.waitFor(async () => {
      const { status, headers } = await send();
      expect([status, headers['retry-after']]).toEqual([503, '2']);
    });
    for (const sending of slow) sending.abort();
    await vi.waitFor(async () => expect((await send()).status).toBe(204));
  });

  it.each([
    ['without a line that names them', () => Buffer.from('nothing')],
    ['of a moment that does not exist', () => bodyOfFiles(deck, [['a.png', PNG, 1e300]])],
    ['shorter than they say', () => bodyOfFiles(deck, [['a.png', PNG]]).subarray(0, -1)],
    ['longer than they say', () => Buffer.concat([bodyOfFiles(deck, [['a.png', PNG]]), PNG])],
    ['with a name that is a path', () => bodyOfFiles(deck, [['../a.png', PNG]])],
    ['twice the same', () => bodyOfFiles(deck, [['a.png', PNG], ['a.png', PNG]])], // biome-ignore format: one line each
  ])('are refused %s', async (_, body) => {
    expect((await sendFiles(anki, body())).status).toBe(400);
    expect((await fileOf('a.png', pass)).status).toBe(404);
  });

  it('go with the deck, and with the account', async () => {
    const before = stored();
    await sendFiles(anki, bodyOfFiles(deck, [['a.png', PNG], ['b.png', PNG]])); // biome-ignore format: short
    expect(stored() - before).toBe(2);
    await sql('DELETE FROM "User" WHERE id = $1', [reader.id]);
    await sweepTrash(TestDataSource);
    expect(stored() - before).toBe(0);
    expect(await sql('SELECT 1 FROM "AnkiTrash"')).toEqual([]);
  });

  it('that no delivery names for two weeks go at night, but not while Anki does not come', async () => {
    await sendFiles(anki, bodyOfFiles(deck, [['a.png', PNG], ['b.png', PNG]])); // biome-ignore format: short
    await sql(`UPDATE "AnkiFile" SET used_at = now() - interval '20 days'`);
    await sql(`UPDATE "AnkiDeck" SET sent_at = now() - interval '19 days'`);
    await cleanDecks(TestDataSource);
    expect((await fileOf('b.png', pass)).status).toBe(200);
    await sync(anki, { files: [['a.png', PNG.length, 1]] });
    await cleanDecks(TestDataSource);
    expect((await fileOf('a.png', pass)).status).toBe(200);
    expect((await fileOf('b.png', pass)).status).toBe(404);
  });
});

describe('several decks', () => {
  const ids = async (deck?: number) => (await session([], deck)).cards.map(({ id }) => id);
  let core: number;
  let mining: number;

  beforeEach(async () => {
    await site.put({ name: 'Core' });
    await site.put({ name: 'Mining' });
    ({ id: core } = await sync(anki, { name: 'Core', ankiId: 55, days: [[1, 2, 3, '4n']] }));
    ({ id: mining } = await sync(anki, { days: [[11, '12n']], css: '.card { color: blue }' }));
  });

  it('are studied together, each in its order, or one alone', async () => {
    const { cards, rules, styles, counts, more } = await session();
    expect(cards.map(({ id }) => id)).toEqual([1, 11, 2, 3, 12, 4]);
    expect(cards.map(({ deck }) => deck)).toEqual([core, mining, core, core, mining, core]);
    // Each one with the files and the rules of its deck.
    expect([cards[0]?.pass, cards[1]?.pass]).toEqual([passFor(core), passFor(mining)]);
    expect(cards.map((card) => card.rules)).toEqual([0, 1, 0, 0, 1, 0]);
    expect(rules).toHaveLength(2);
    expect(Object.keys(styles)).toHaveLength(2);
    expect({ counts, more }).toEqual({ counts: { due: 4, learning: 0, fresh: 2, later: 0, done: 0 }, more: 0 });

    expect(await ids(mining)).toEqual([11, 12]);
    expect((await session([], mining)).counts).toMatchObject({ due: 1, fresh: 1 });
    const { deck } = await seedDeck(who.signedIn.id, []);
    expect((await site.post('session', { have: [], deck })).body).toMatchObject({ ready: false, cards: [] });
    expect(await views()).toMatchObject([
      { id: core, name: 'Core', status: 'ready', counts: { due: 3, fresh: 1 } },
      { id: mining, name: 'Mining', status: 'ready', counts: { due: 1, fresh: 1 } },
    ]);
    const { waiting } = (await request(app).get('/v1/user/study/waiting')).body;
    expect(waiting).toMatchObject({ due: 4, fresh: 2 });
  });

  it('stop and are removed one by one', async () => {
    await stop(core);
    expect((await views()).map(({ status }) => status)).toEqual(['paused', 'ready']);
    expect(await ids()).toEqual([11, 12]);
    expect(await session([], core)).toMatchObject({ ready: false, cards: [] });
    await review(await answer(11, 3));
    expect((await remove(false, core)).status).toBe(200);
    expect(await views()).toMatchObject([{ id: mining, waiting: 1 }]);
    // Nor is one of somebody else touched.
    await stop(mining);
    who.signedIn = other;
    await site.patch({ deck: mining });
    expect((await remove(true, mining)).status).toBe(404);
    who.signedIn = reader;
    expect(await views()).toMatchObject([{ id: mining, status: 'paused' }]);
  });

  it('get their answers in one delivery, but for the ones that this Anki does not have', async () => {
    const [first, second] = [await answer(1, 3), await answer(11, 1)];
    expect(await review(first, second)).toMatchObject([
      { card: 1, status: 'saved' },
      { card: 11, status: 'saved', schedule: { state: 'relearning' } },
    ]);
    expect((await anki.decks()).map(({ answers }) => answers)).toEqual([1, 1]);
    // While they are at one deck, the answers to the other wait too.
    expect((await anki.post('/deck/answers/claim')).body).toEqual({ answers: [], wait: expect.any(Number) });
    const work = await linkAnki(reader, ['Core']);
    expect(await claim(work)).toMatchObject([{ id: first.clientId, card: 1 }]);
    expect(await claim(anki)).toMatchObject([{ id: second.clientId, card: 11 }]);
    await done(anki, [{ id: second.clientId, row: 7 }]);
    expect((await views()).map(({ waiting }) => waiting)).toEqual([1, 0]);
  });

  it('do not give an answer while it is not known which one of Anki a deck is', async () => {
    const first = await answer(1, 3);
    await review(first);
    await anki.put('/deck', { deck: core, blocked: 'missing' });
    await site.put({ name: 'Core' });
    expect(await claim(anki)).toEqual([]);
    await sync(anki, { name: 'Core', ankiId: 55, days: [[1, 2]] });
    expect(await claim(anki)).toMatchObject([{ id: first.clientId }]);
  });

  it('take the place of one that never could come, but not of one that FSRS puts right', async () => {
    const work = await linkAnki(reader, ['Big', 'Big::One', 'Odd', 'Off']);
    for (const [name, blocked] of [
      ['Off', 'fsrs'],
      ['Big', 'big'],
      ['Odd', 'filtered'],
    ] as const) {
      const { body } = await site.put({ name });
      await work.put('/deck', { deck: body.decks.at(-1).id, blocked });
    }
    // The first of them gave its place to the second already.
    expect((await views()).map(({ name }) => name)).toEqual(['Core', 'Mining', 'Off', 'Odd']);
    await site.put({ name: 'Big' });
    await work.put('/deck', { deck: (await views()).at(-1)?.id, blocked: 'big' });
    expect((await site.put({ name: 'Big::One' })).status).toBe(200);
    expect((await views()).map(({ name }) => name)).toEqual(['Core', 'Mining', 'Off', 'Big::One']);
  });

  it('can change a card between them, and its answers go with it', async () => {
    const moved = await answer(11, 3);
    await review(moved);
    // Its new deck comes first: until the other one does, it is in both and comes once.
    await sync(anki, { name: 'Core', ankiId: 55, days: [[1, 11]] });
    expect((await ids()).filter((id) => id === 11)).toHaveLength(1);
    await sync(anki, { days: [['12n']], css: '.card { color: blue }' });
    await sync(anki, { name: 'Core', ankiId: 55, days: [[1, 11]] });
    expect((await views()).map(({ waiting }) => waiting)).toEqual([1, 0]);
    expect(await ids()).toEqual([1, 12]);

    // A page that was open says the deck it had. One from before there were several says none.
    const [here, old] = [await answer(1, 3, { deck: mining }), await answer(1, 3, { deck: null })];
    expect(await review(here, old)).toMatchObject([{ status: 'saved' }, { status: 'saved' }]);
    expect((await views()).map(({ waiting }) => waiting)).toEqual([3, 0]);
  });

  it('are not one inside another, nor without end', async () => {
    const many = Array.from({ length: 12 }, (_, i) => `Deck ${i}`);
    await linkAnki(reader, ['core::Verbs', 'Corean', ...many]);
    expect((await site.put({ name: 'core::Verbs' })).status).toBe(400);
    expect((await site.put({ name: 'Corean' })).status).toBe(200);
    const statuses: number[] = [];
    for (const name of many) statuses.push((await site.put({ name })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 400, 400, 400, 400, 400]);
    // Choosing again one that is here changes nothing.
    expect((await site.put({ name: 'Mining' })).body.decks).toHaveLength(10);
  });

  it('share the room for their files', async () => {
    await sql(
      `INSERT INTO "AnkiFile" (deck_id, name, size, modified, key, type) VALUES ($1, 'all.mp4', 2000000000, 1, 'x', 'video/mp4')`,
      [core],
    );
    await sync(anki, { days: [[11]], files: [['a.png', PNG.length, 1]] });
    expect((await views())[1]?.problems).toEqual({ files: 1 });
    await sendFiles(anki, bodyOfFiles(mining, [['a.png', PNG]]));
    expect((await fileOf('a.png', passFor(mining))).status).toBe(404);
  });
});

it('a deck whose Anki does not come for two months is emptied, and comes back when it does', async () => {
  await site.put({ name: 'Mining' });
  const { id } = await sync(anki);
  await sendFiles(anki, bodyOfFiles(id, [['a.png', PNG]]));
  await review(await answer(1, 3));
  await sql(`UPDATE "AnkiDeck" SET sent_at = now() - interval '61 days'`);
  await cleanDecks(TestDataSource);

  expect(await view()).toMatchObject({ status: 'paused', problems: { idle: true }, sentAt: null, waiting: 1 });
  expect(await sql('SELECT 1 FROM "AnkiCard"')).toEqual([]);
  expect((await fileOf('a.png', passFor(id))).status).toBe(404);
  expect(await claim(anki)).toHaveLength(1);
  expect((await resume()).body.decks[0]).toMatchObject({ status: 'asked', problems: {} });
  expect((await sync(anki)).missing.cards).toHaveLength(4);
  expect((await view()).status).toBe('ready');
});

it('what came of a deck that never got here whole goes after two months too', async () => {
  await site.put({ name: 'Mining' });
  const { id } = await anki.deck();
  const { styles, cards } = deckOf({});
  await anki.put('/deck/cards', { deck: id, styles, cards });
  await sendFiles(anki, bodyOfFiles(id, [['a.png', PNG]]));
  const here = () =>
    sql('SELECT (SELECT count(*)::int FROM "AnkiCard") AS cards, (SELECT count(*)::int FROM "AnkiFile") AS files');
  await cleanDecks(TestDataSource);
  expect(await here()).toEqual([{ cards: 4, files: 1 }]);
  await sql(`UPDATE "AnkiDeck" SET created_at = now() - interval '61 days'`);
  await cleanDecks(TestDataSource);
  expect(await here()).toEqual([{ cards: 0, files: 0 }]);
  // It can still come.
  expect(await view()).toMatchObject({ status: 'asked', problems: {} });
  expect((await sync(anki)).status).toBe(204);
});

describe('what an add-on sends wrong', () => {
  let deck: number;
  beforeEach(async () => {
    await site.put({ name: 'Mining' });
    ({ id: deck } = await anki.deck());
  });

  it.each([
    ['no days', { days: [] }],
    ['days that go back', { days: [2, 1].map((day) => ({ ends: Date.now() + day * DAY, cards: [] })) }],
    ['a day of another year', { days: [{ ends: Date.UTC(2050, 0), cards: [] }] }],
    ['a clock that does not exist', { utcOffset: 5_000 }],
    ['an hour that does not exist', { dayStartHour: 24 }],
    ['a card without its dates', { cards: [] }],
    ['a card without its preset', { decks: [] }],
    ['a name that is none', { name: ' ' }],
  ])('%s', async (_, wrong) => {
    const good = deckOf({});
    await anki.put('/deck/cards', { deck, styles: good.styles, cards: good.cards });
    expect((await anki.put('/deck', { deck, ...good.snapshot, ...wrong })).status).toBe(400);
    expect((await view()).status).toBe('asked');
  });

  it('cards without a style, or twice', async () => {
    const { cards, styles } = deckOf({});
    expect((await anki.put('/deck/cards', { deck, styles: [], cards })).status).toBe(400);
    expect((await anki.put('/deck/cards', { deck, styles, cards: [...cards, cards[0]] })).status).toBe(400);
    expect((await anki.put('/deck/cards', { deck, styles, cards: [] })).status).toBe(400);
  });

  it('takes it zipped, and not more than it says once it is not', async () => {
    const { cards, styles } = deckOf({ text: () => 'x'.repeat(1_000) });
    const zipped = (body: object) =>
      anki
        .put('/deck/cards')
        .set({ 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' })
        .serialize((packed) => packed)
        .send(gzipSync(JSON.stringify(body)));
    expect((await zipped({ deck, styles, cards })).status).toBe(204);
    const huge = cards.map((card) => ({ ...card, front: 'x'.repeat(3_000_000) }));
    const { status, body } = await zipped({ deck, styles, cards: huge });
    expect([status, body.detail]).toEqual([400, 'Could not read the body: request entity too large']);
  });
});

it('an administrator who is in the account can see how the deck is, and nothing more', async () => {
  await linkAnki(reader);
  who.impersonatedBy = '1';
  try {
    expect((await site.get()).status).toBe(200);
    const answers = await Promise.all([
      site.put({ name: 'Core' }),
      site.patch({ deck: 1 }),
      site.post('keep', { deck: 1 }),
      site.post('session', { have: [] }),
      site.post('reviews', { reviews: [] }),
      site.post('undo', { clientId: randomUUID() }),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403, 403]);
  } finally {
    who.impersonatedBy = undefined;
  }
});
