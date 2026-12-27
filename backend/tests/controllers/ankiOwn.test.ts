import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddonState } from '@brigadasos/nadeshiko-shared/ankiAddon';
import type { AddonOwnDelivery, AnkiOwnState, OwnNote } from '@brigadasos/nadeshiko-shared/ankiOwn';
import type { StudyRating } from '@brigadasos/nadeshiko-shared/study';
import { AppDataSource } from '@config/database';
import type { User } from '@app/models/User';
import { saveReviews, undoReview } from '@app/services/study/reviews';
import { seedCoreFixtures } from '../fixtures/core';
import { type Anki, app, linkAnki, sql, who } from '../helpers/ankiDeck';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { DAY, MINUTE, seedAnkiDeck } from '../helpers/studyFixtures';
import { lookupOf, manyWords, storeWords } from '../services/study/import/files';

const WORDS = manyWords(4);
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  loadWordAttributionLookup: async () => lookupOf(manyWords(4)),
}));

setupTestSuite();
useRawQueriesAgainstTestDb();

let reader: User;
let anki: Anki;

const keyOf = (n: number) => `${WORDS[n].id}:${WORDS[n].kana}:reading`;
const TYPE = {
  id: 1797897600001,
  name: 'Nadeshiko',
  fields: ['Word', 'Note'],
  front: '{{Word}}',
  back: '{{Note}}',
  css: '',
};
const own = (path = '') => `/v1/user/anki/own${path}`;
const look = async () => (await request(app).get(own())).body as AnkiOwnState;
const turn = (on: boolean) =>
  request(app)
    .put(own())
    .send({ on, type: on ? TYPE : undefined, reader: reader.id });
const lacking = async () =>
  ((await request(app).get(own('/cards'))).body.cards as Array<{ key: string }>).map(({ key }) => key);
const noteOf = (n: number, more: Partial<OwnNote> = {}): OwnNote => ({
  key: keyOf(n),
  fields: { Word: WORDS[n].text },
  tags: ['nadeshiko'],
  media: [{ name: 'abc.webp', url: 'https://cdn.example.com/abc.webp' }],
  ...more,
});
const make = (...notes: OwnNote[]) => request(app).post(own('/notes')).send({ notes, reader: reader.id });
const claim = async (by = anki) => (await by.post('/own/claim')).body as AddonOwnDelivery;
const done = (results: object[], by = anki) => by.post('/own/done', { results });
const pending = async () => ((await anki.get('/state')).body as AddonState).own;
async function answer(n: number, rating: StudyRating, ago: number): Promise<string> {
  const clientId = randomUUID();
  const given = { clientId, key: keyOf(n), rating, reviewedAt: Date.now() - ago, durationMs: 4_000, segmentId: null };
  await saveReviews(AppDataSource, reader.id, [given]);
  return clientId;
}
/** The first card, whole, already in Anki. */
async function sent() {
  await turn(true);
  await make(noteOf(0));
  const { cards } = await claim();
  await done(cards.map(({ id }) => ({ id })));
  return cards[0];
}

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  const { users } = await seedCoreFixtures();
  reader = users.david;
  Object.assign(who, { signedIn: reader, others: [reader], impersonatedBy: undefined });
  await storeWords(WORDS);
  anki = await linkAnki(reader);
  await answer(0, 3, 20 * DAY);
  await answer(0, 3, 10 * DAY);
  await answer(1, 4, 5 * DAY);
});

describe('the words studied here, in Anki', () => {
  it('stay here until the reader says so, and need an Anki', async () => {
    expect(await look()).toEqual({ on: false, there: 0, waiting: 0, lacking: 2 });
    await make(noteOf(0));
    expect(await look()).toMatchObject({ waiting: 0, lacking: 2 });
    expect((await claim()).cards).toEqual([]);
    await sql('DELETE FROM "AnkiLink"');
    expect((await turn(true)).status).toBe(404);
  });

  it('go with their note, their dates and all their history, once', async () => {
    expect((await turn(true)).body).toMatchObject({ on: true, lacking: 2 });
    expect(await lacking()).toEqual([keyOf(0), keyOf(1)]);
    expect((await make(noteOf(0), noteOf(1))).body).toMatchObject({ lacking: 0, waiting: 2 });
    expect(await pending()).toBe(2);
    const { cards, deck, type, wait } = await claim();
    expect({ deck, type, wait }).toEqual({ deck: 'Nadeshiko SRS', type: TYPE, wait: null });
    const [first] = cards;
    const [card] = await sql('SELECT * FROM "StudyCard" WHERE id = $1', [first.id]);
    expect(first).toMatchObject({
      guid: `nadeshiko:${WORDS[0].id}:${WORDS[0].kana}`,
      note: {
        fields: { Word: WORDS[0].text },
        media: [{ name: 'abc.webp', url: 'https://cdn.example.com/abc.webp' }],
        type: card.state,
        interval: card.interval_days,
        reps: 2,
        suspended: false,
      },
    });
    expect(first.note?.log.map(([, ease, , last]) => [ease, last !== 0])).toEqual([
      [3, false],
      [3, true],
    ]);
    expect(first.answers).toHaveLength(2);
    // Taken, and not again until it says what became of them.
    expect((await claim()).cards).toEqual([]);
    expect((await done(cards.map(({ id }) => ({ id })))).status).toBe(204);
    expect(await look()).toEqual({ on: true, there: 2, waiting: 0, lacking: 0 });
    expect(await pending()).toBe(0);
  });

  it('take there each answer given here afterwards, once the reader stops, and no more', async () => {
    const card = await sent();
    const id = await answer(0, 1, MINUTE);
    expect(await pending()).toBe(1);
    const last = await answer(0, 3, 1_000);
    const { cards, wait } = await claim();
    expect(cards).toEqual([]);
    expect(wait).toBeGreaterThan(20);
    await undoReview(AppDataSource, reader.id, last);
    const next = await claim();
    expect(next.cards).toEqual([
      { id: card.id, guid: card.guid, note: null, answers: [expect.objectContaining({ id, rating: 1, ms: 4_000 })] },
    ]);
    // One more while Anki writes that one.
    const more = await answer(0, 3, 40_000);
    await done([{ id: card.id }]);
    expect((await claim()).cards[0].answers.map((one) => one.id)).toEqual([more]);
  });

  it('get the answers given there, and those that went from here do not come back', async () => {
    const card = await sent();
    const state = (await anki.get('/state')).body as AddonState;
    expect(state.reviews[0]).toEqual({
      decksQuery: 'tag:nadeshiko-srs',
      wordField: 'Word',
      readingField: 'WordReading',
    });
    const inAnki = {
      word: WORDS[0].text,
      reading: WORDS[0].kana,
      wordId: WORDS[0].id,
      type: 2,
      queue: 2,
      due: 130,
      interval: 30,
    };
    const log = card.note?.log ?? [];
    const send = async (rows: unknown[]) =>
      (await anki.post('/reviews', { day0: Date.now() - 100 * DAY, cards: [{ ...inAnki, log: rows }] })).body;
    expect(await send(log)).toEqual({ cards: 0, reviews: 0 });
    expect(await send([...log, [Date.now() - MINUTE, 3, 30, 10, 500, 3_000, 1]])).toEqual({ cards: 1, reviews: 1 });
    expect(await pending()).toBe(0);
  });

  it('that came from Anki, or are in a deck reviewed in both places, do not go', async () => {
    await sql(`UPDATE "StudyCard" SET added_from = 'anki' WHERE word_id = $1`, [WORDS[0].id]);
    await seedAnkiDeck(reader.id, [{ word: { id: WORDS[1].id, kana: [WORDS[1].kana] } }]);
    await turn(true);
    expect(await lacking()).toEqual([]);
    await make(noteOf(0), noteOf(1));
    expect(await look()).toMatchObject({ lacking: 0, waiting: 0 });
  });

  it('that the reader deletes there do not come again, unless they turn it on again', async () => {
    const card = await sent();
    const other = await linkAnki(reader);
    await answer(0, 3, MINUTE);
    // Another computer may not have synced yet: it goes on waiting for the first.
    expect((await claim(other)).cards).toHaveLength(1);
    await done([{ id: card.id, gone: true }], other);
    expect(await pending()).toBe(1);
    await sql(`UPDATE "AnkiOwnCard" SET claimed_at = now() - interval '11 minutes'`);
    await claim();
    await done([{ id: card.id, gone: true }]);
    expect(await pending()).toBe(0);
    await answer(0, 3, 40_000);
    expect(await pending()).toBe(0);
    await turn(false);
    await turn(true);
    expect(await lacking()).toContain(keyOf(0));
  });

  it('go again to another Anki, when the one they went to is no longer linked', async () => {
    await sent();
    await answer(0, 3, MINUTE);
    await sql('DELETE FROM "AnkiLink"');
    expect(await look()).toMatchObject({ there: 0, lacking: 0 });
    anki = await linkAnki(reader);
    expect([await pending(), (await look()).lacking]).toEqual([0, 2]);
    await make(noteOf(0));
    const [card] = (await claim()).cards;
    expect([card.note?.log.length, card.answers.length]).toEqual([3, 3]);
    await done([{ id: card.id }]);
    expect(await look()).toMatchObject({ there: 1, waiting: 0, lacking: 1 });
  });

  it('stop when it is turned off, and what was answered meanwhile goes when it is on again', async () => {
    await sent();
    await turn(false);
    await answer(0, 3, MINUTE);
    expect([await pending(), (await claim()).cards]).toEqual([0, []]);
    await turn(true);
    expect(await pending()).toBe(1);
  });

  it('wait while nothing goes into any Anki', async () => {
    await turn(true);
    await make(noteOf(0));
    await sql('INSERT INTO "AnkiHold" DEFAULT VALUES');
    expect((await claim()).cards).toEqual([]);
  });

  it('are the reader’s own business, and take no file from elsewhere', async () => {
    who.impersonatedBy = '1';
    expect((await turn(true)).status).toBe(403);
    who.impersonatedBy = undefined;
    await turn(true);
    await make(noteOf(0, { media: [{ name: 'x.webp', url: 'https://elsewhere.org/x.webp' }, { name: '../x.webp' }] }));
    expect((await claim()).cards[0].note?.media).toEqual([]);
  });

  it('do not offer their deck as one more to review here', async () => {
    const names = async () => (await request(app).get('/v1/user/anki/deck')).body.names;
    await sql(`UPDATE "AnkiLink" SET collection = '{"decks":["Mining","Nadeshiko SRS"],"main":"Nadeshiko SRS"}'`);
    expect(await names()).toContain('Nadeshiko SRS');
    await turn(true);
    expect((await request(app).get('/v1/user/anki/deck')).body).toMatchObject({ names: ['Mining'], main: null });
  });
});
