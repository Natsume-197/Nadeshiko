import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { noteCard, noteTarget } from '@brigadasos/nadeshiko-shared/study';
import type { CardPage, DeckSettings, StudySummary } from '@brigadasos/nadeshiko-shared/studyApi';
import {
  type ImportedCard,
  type ImportedLook,
  type ImportedNoteType,
  LOOK_FILE,
  MAX_NOTE_TYPES,
  type MissingFile,
  type SentFiles,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { DAY, KAO, keyOf, knew, NOMU, seedDeck, seedWords, TABERU } from '../helpers/studyFixtures';
import { bringIn, lookupOf, sendFile } from '../services/study/import/files';

const { folder } = vi.hoisted(() => ({ folder: { path: '' } }));
vi.mock('@config/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@config/config')>();
  const config = Object.defineProperty({ ...actual.config }, 'USER_DICTIONARIES_DIR', { get: () => folder.path });
  return { ...actual, config };
});
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes: async () => new Map(),
}));

import { buildApplication } from '@config/application';
import { AppDataSource } from '@config/database';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { sweepTrash } from '@app/services/anki/deck/files';
import { lookPassFor } from '@app/services/anki/deck/pass';
import { actOnCards, changeDeck, editCard, moveCard } from '@app/services/study/actions';
import { addCards } from '@app/services/study/cards';
import { deleteDeck } from '@app/services/study/deckChanges';
import { loadDecks } from '@app/services/study/decks';
import { beginApply, cancelImport, findImport } from '@app/services/study/import/batches';
import { applyImport } from '@app/services/study/import/bring';
import { undoImport } from '@app/services/study/import/undo';
import { cleanOwn } from '@app/services/study/own/files';
import type { StudySessionCard } from '@app/services/study/session';

setupTestSuite();
useRawQueriesAgainstTestDb();

const sql = (query: string, values: unknown[] = []) => TestDataSource.query(query, values);
const PNG = Buffer.from('\x89PNG\r\n\x1a\ncontent', 'latin1');
const FONT = Buffer.from('wOF2content', 'latin1');

let reader: User;
let other: User;
let signedIn: User;
let now: number;

const app = buildApplication({
  rateLimit: false,
  beforeRoutes: [
    (req, _res, next) => {
      req.user = signedIn;
      req.auth = { type: AuthType.SESSION } as never;
      next();
    },
  ],
  mountRoutes: (instance) => {
    instance.use('/', router);
  },
});
const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) =>
  request(app)[method](`/v1/user/study${path}`).send(body);

const WORDS = [TABERU, NOMU, KAO];
const LOOKUP = lookupOf(WORDS.map(({ id, kanji, kana }) => ({ id, text: kanji?.[0] ?? '', kana: kana[0] ?? '' })));
const DECK = 'Kaishi';

/** What the server never opens. */
const packed = (text: string) => `t${text}`;
const TYPES: ImportedNoteType[] = [
  { name: 'Vocab', data: packed('its templates'), files: [['_font.woff2', FONT.length]] },
  { name: 'Grammar', data: packed('others'), files: [] },
];
const FIRST_NOTE = 1_622_548_800_123;
const keyOfNote = (n: number, ord = 0) => `note:${noteCard(FIRST_NOTE + n, ord)}`;

/** A card of the note number `n` of a deck of Anki, studied five days ago. */
const card = (
  n: number,
  word: string,
  { look = {}, ...more }: Partial<Omit<ImportedCard, 'look'>> & { look?: Partial<ImportedLook> } = {},
): ImportedCard => ({
  word,
  state: 'review',
  dueAt: now - DAY,
  days: 5,
  reviews: [[now - 6 * DAY + n, 3, 0, 5]],
  deck: DECK,
  look: {
    type: 0,
    note: FIRST_NOTE + n,
    ord: 0,
    deck: `${DECK}::1`,
    ...(look.ord
      ? {}
      : { text: { title: `note ${n}`, data: packed(`text ${n}`), files: [[`photo${n}.png`, PNG.length]] } }),
    ...look,
  },
  ...more,
});
/** The deck of these tests: a word, the other card of its note, the same word on another note, something that is no word and
 * a new word. */
const deck = (): ImportedCard[] => [
  card(1, '食べる'),
  card(1, '', { look: { ord: 1 } }),
  card(2, '食べる'),
  card(3, '〜ば〜ほど'),
  card(4, '飲む', { state: 'new', dueAt: undefined, days: undefined, reviews: [] }),
];
const WHOLE = [keyOf(TABERU), keyOfNote(1, 1), keyOfNote(2), keyOfNote(3), keyOf(NOMU)];

const send = (cards: ImportedCard[], types = TYPES) => sendFile(signedIn.id, cards, LOOKUP, { types });
const bring = async (cards = deck(), media = true): Promise<number> => {
  const id = await send(cards);
  await bringIn(signedIn.id, id, LOOKUP, { media });
  return id;
};

interface StudyOverview {
  summary: StudySummary;
}

interface Here {
  key: string;
  deck: string | null;
  /** What the note of its last look says, and how many it has had. */
  text: string | null;
  looks: number;
  removed: boolean;
}
/** The reader's cards, as they are now. */
const cardsHere = async (): Promise<Here[]> => {
  const rows: Array<Omit<Here, 'key'> & { word_id: number; reading: string; kind: number }> = await sql(
    `SELECT c.word_id, c.reading, c.kind, d.name AS deck, c.removed_at IS NOT NULL AS removed,
            (SELECT count(*)::int FROM "StudyCardLook" l WHERE l.card_id = c.id) AS looks,
            (SELECT n.data FROM "StudyCardLook" l JOIN "StudyOwnNote" n ON n.id = l.note_id
              WHERE l.card_id = c.id ORDER BY l.note_id DESC LIMIT 1) AS text
       FROM "StudyCard" c LEFT JOIN "StudyDeck" d ON d.id = c.deck_id WHERE c.user_id = $1 ORDER BY c.id`,
    [signedIn.id],
  );
  return rows.map(({ word_id, reading, kind, ...row }) => ({
    ...row,
    key: kind === 4 ? `note:${reading}` : `${word_id}:${reading}:reading`,
  }));
};
const keysHere = async () => (await cardsHere()).filter(({ removed }) => !removed).map(({ key }) => key);
const lookOf = async (key: string) => (await cardsHere()).find((one) => one.key === key)?.text;
const rowsOf = async (table: string): Promise<number> =>
  (await sql(`SELECT count(*)::int AS rows FROM "${table}"`))[0].rows;

const session = async (): Promise<StudySessionCard[]> => (await call('post', '/session', { have: [] })).body.cards;
const inSession = async (key: string) => (await session()).find((one) => one.key === key);
const missing = async (): Promise<MissingFile[]> => (await call('get', '/files/missing')).body.files;
const sendFiles = (files: ReadonlyArray<[number, number, Buffer]>) => {
  const sent: SentFiles = { reader: signedIn.id, files: files.map(([id, file, bytes]) => [id, file, bytes.length]) };
  const body = Buffer.concat([Buffer.from(`${JSON.stringify(sent)}\n`), ...files.map(([, , bytes]) => bytes)]);
  return request(app).post('/v1/user/study/files').set('Content-Type', 'application/octet-stream').send(body);
};
/** All that is missing, as the device that has the file would send it. */
const sendMissing = async () =>
  sendFiles((await missing()).map(([id, file, name]) => [id, file, name.endsWith('.png') ? PNG : FONT]));
const fileOf = (pass: string | undefined, name: string) =>
  request(app).post('/internal/anki/file').send({ pass, name });
const deckId = async (name = DECK) =>
  (await loadDecks(TestDataSource, signedIn.id)).find((one) => one.name === name)?.id ?? 0;

/** The files that are in the private store. */
const stored = () =>
  readdirSync(folder.path, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;

beforeAll(() => {
  folder.path = mkdtempSync(join(tmpdir(), 'study-looks-'));
});
afterAll(() => rmSync(folder.path, { recursive: true, force: true }));

beforeEach(async () => {
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  signedIn = reader;
  now = Date.now();
  rmSync(folder.path, { recursive: true, force: true });
  // Writing takes a transaction of its own, which here is a point inside the one of the test.
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  await seedWords(WORDS);
});

describe('a deck that is to stay as it was', () => {
  it('comes whole: the first card of a word is the one of that word, and the others are cards of their own', async () => {
    const id = await send(deck());
    const { found } = await findImport(TestDataSource, reader.id, id);
    expect(found).toMatchObject({ words: 5, looks: 5, unknown: 0, ambiguous: 0, reviews: 4, pictures: 4 });
    expect(await cardsHere()).toEqual([]);

    await bringIn(reader.id, id, LOOKUP, { media: true });
    expect(await cardsHere()).toEqual(
      WHOLE.map((key, i) => ({
        key,
        deck: DECK,
        text: packed(`text ${[1, 1, 2, 3, 4][i]}`),
        looks: 1,
        removed: false,
      })),
    );
    // What a note says is kept once, for both of its cards.
    expect(await rowsOf('StudyOwnNote')).toBe(4);
    expect((await findImport(TestDataSource, reader.id, id)).status).toBe('done');
  });

  it('is the same when the job stops after each step and goes on in another one', async () => {
    const many = Array.from({ length: 150 }, (_, n) => card(n + 10, n % 2 ? '食べる' : '〜ば〜ほど'));
    const id = await send([...deck(), ...many]);
    await beginApply(TestDataSource, reader.id, id, { settings: false, media: true });
    const clock = vi.spyOn(Date, 'now');
    let jobs = 0;
    for (let ended = false; !ended; jobs += 1) {
      // The time is up once the first step is done.
      let looks = 0;
      const until = now + 1_000;
      clock.mockImplementation(() => (looks++ > 0 && jobs < 2 ? until : now));
      const step = await applyImport(TestDataSource, String(id), LOOKUP, until);
      clock.mockReset();
      ended = step?.ended ?? true;
      if (jobs > 5) break;
    }
    clock.mockRestore();
    const here = await cardsHere();
    expect(here).toHaveLength(155);
    expect(here.filter(({ key }) => key === keyOf(TABERU))).toMatchObject([{ text: packed('text 1'), looks: 1 }]);
    expect(here.every(({ looks }) => looks === 1)).toBe(true);
  });

  it('takes nothing from another deck that has its words', async () => {
    const mine = (await seedDeck(reader.id, [], { name: 'Mine' })).deck;
    await addCards(TestDataSource, reader.id, [
      { wordId: TABERU.id, reading: 'たべる', origin: 'word', deckId: mine },
      { wordId: NOMU.id, reading: 'のむ', origin: 'word', deckId: mine },
    ]);
    const { found } = await findImport(TestDataSource, reader.id, await send(deck()));
    expect(found).toMatchObject({ merged: 0, looks: 5 });
    await bring();
    expect(await cardsHere()).toMatchObject([
      { key: keyOf(TABERU), deck: 'Mine', looks: 0 },
      { key: keyOf(NOMU), deck: 'Mine', looks: 0 },
      ...[keyOfNote(1), keyOfNote(1, 1), keyOfNote(2), keyOfNote(3), keyOfNote(4)].map((key) => ({ key, deck: DECK })),
    ]);
    // Nor does it come twice.
    await bring();
    expect(await keysHere()).toHaveLength(7);
  });

  it('gives its look to the cards that the same deck brought before without it', async () => {
    const plain = deck().flatMap(({ look, ...one }) => (look?.ord === 0 && look.note !== FIRST_NOTE + 3 ? [one] : []));
    await sendFile(reader.id, plain, LOOKUP).then((id) => bringIn(reader.id, id, LOOKUP));
    expect(await keysHere()).toEqual([keyOf(TABERU), keyOf(NOMU)]);
    // The one they put in another deck has the answers of its card, so it is still that one.
    const apart = (await seedDeck(reader.id, [], { name: 'Apart' })).deck;
    await changeDeck(TestDataSource, reader.id, [keyOf(TABERU)], apart);

    await bring();
    const here = await cardsHere();
    expect(here.map(({ key }) => key).toSorted()).toEqual(WHOLE.toSorted());
    expect(here.slice(0, 2)).toMatchObject([
      { key: keyOf(TABERU), deck: 'Apart', text: packed('text 1') },
      { key: keyOf(NOMU), deck: DECK, text: packed('text 4') },
    ]);
  });

  it('finds its cards again wherever the reader has them, and shows what the last file says', async () => {
    await bring();
    await moveCard(TestDataSource, reader.id, keyOf(TABERU), { wordId: KAO.id, reading: 'かお' });
    const apart = (await seedDeck(reader.id, [], { name: 'Apart' })).deck;
    await changeDeck(TestDataSource, reader.id, [keyOfNote(3)], apart);
    const changed = deck().map((one) =>
      one.look?.text ? { ...one, look: { ...one.look, text: { ...one.look.text, data: packed('changed') } } } : one,
    );
    await bring(changed);
    const here = await cardsHere();
    expect(here).toHaveLength(5);
    expect(here.every(({ text, looks }) => text === packed('changed') && looks === 2)).toBe(true);
    expect(here.find(({ key }) => key === keyOf(KAO))).toBeDefined();
    expect(here.find(({ key }) => key === keyOfNote(3))?.deck).toBe('Apart');
  });

  it('does not bring back what the reader took out of it, until its deck is gone', async () => {
    await bring();
    await actOnCards(TestDataSource, reader.id, 'remove', [keyOf(NOMU), keyOfNote(3)], { existing: true });
    await bring();
    expect(await keysHere()).toHaveLength(3);
    await deleteDeck(TestDataSource, reader.id, await deckId(), { moveTo: null, lose: false });
    expect(await keysHere()).toEqual([]);
    await bring();
    expect((await keysHere()).toSorted()).toEqual(WHOLE.toSorted());
  });

  it('is taken back whole, with its files', async () => {
    const id = await bring();
    await sendMissing();
    expect(stored()).toBe(5);
    await undoImport(TestDataSource, reader.id, id);
    expect(await cardsHere()).toEqual([]);
    for (const table of ['StudyOwnNote', 'StudyNoteType', 'StudyCardLook', 'StudyLookName', 'StudyLookFile']) {
      expect(`${table}: ${await rowsOf(table)}`).toBe(`${table}: 0`);
    }
    await sweepTrash(TestDataSource);
    expect(stored()).toBe(0);
  });

  it('leaves the cards that the reader has gone on with: a word shows our design, and the others the only one they have', async () => {
    const id = await bring();
    for (const key of [keyOf(TABERU), keyOfNote(3)]) {
      const saved = await call('post', '/reviews', { reviews: [{ ...knew(TABERU, now), key }] });
      expect(saved.body.results).toMatchObject([{ status: 'saved' }]);
    }
    await undoImport(TestDataSource, reader.id, id);
    expect(await cardsHere()).toMatchObject([
      { key: keyOf(TABERU), looks: 0 },
      { key: keyOfNote(3), looks: 1, text: packed('text 3') },
    ]);
    expect(await rowsOf('StudyOwnNote')).toBe(1);
  });

  it('gives back the look that a card had before the import that is undone', async () => {
    await bring();
    const id = await bring(
      deck().map((one) =>
        one.look?.text ? { ...one, look: { ...one.look, text: { ...one.look.text, data: packed('changed') } } } : one,
      ),
    );
    expect(await lookOf(keyOfNote(3))).toBe(packed('changed'));
    await undoImport(TestDataSource, reader.id, id);
    expect(await lookOf(keyOfNote(3))).toBe(packed('text 3'));
    expect(await lookOf(keyOf(TABERU))).toBe(packed('text 1'));
  });

  it('leaves nothing behind when it is given up', async () => {
    const id = await send(deck());
    expect(await rowsOf('StudyOwnNote')).toBe(4);
    await cancelImport(TestDataSource, reader.id, id);
    expect(await rowsOf('StudyOwnNote')).toBe(0);
    expect(await rowsOf('StudyLookFile')).toBe(0);
    // Nor when another one takes its place.
    await send(deck());
    await send(deck());
    expect(await rowsOf('StudyOwnNote')).toBe(4);
  });
});

describe('its cards', () => {
  it('come to the session with what draws them, and one of no word with what it says', async () => {
    await bring();
    const word = await inSession(keyOf(TABERU));
    expect(word?.word.headword).toBe('食べる');
    expect(word?.look).toMatchObject({ note: FIRST_NOTE + 1, ord: 0, deck: `${DECK}::1`, data: packed('text 1') });
    // The other card of its note says the same, from another side.
    expect(await inSession(keyOfNote(1, 1))).toMatchObject({ look: { ...word?.look, ord: 1 } });
    const ownKind = await inSession(keyOfNote(3));
    expect(ownKind).toMatchObject({
      word: { id: keyOfNote(3), headword: 'note 3' },
      scene: null,
      own: null,
      look: { note: FIRST_NOTE + 3, data: packed('text 3') },
    });

    const templates = await call('get', `/note-types/${word?.look?.type}`);
    expect(templates.body).toEqual(TYPES[0]);
    expect(templates.headers['cache-control']).toContain('immutable');
    signedIn = other;
    expect((await call('get', `/note-types/${word?.look?.type}`)).status).toBe(404);
  });

  it('show our design in a deck that is set so, but for the ones that have no other', async () => {
    await bring();
    const patched = await call('patch', `/decks/${await deckId()}`, { settings: { asInAnki: false } });
    expect(patched.status).toBeLessThan(300);
    expect((await loadDecks(TestDataSource, reader.id))[0]?.own).toEqual({ asInAnki: false });
    expect((await inSession(keyOf(TABERU)))?.look).toBeNull();
    expect((await inSession(keyOfNote(3)))?.look).toMatchObject({ data: packed('text 3') });
    await call('patch', `/decks/${await deckId()}`, { settings: { asInAnki: null } });
    expect((await inSession(keyOf(TABERU)))?.look).toMatchObject({ data: packed('text 1') });
    const wrong: unknown = { asInAnki: true } satisfies DeckSettings;
    expect((await call('patch', `/decks/${await deckId()}`, { settings: wrong as object })).status).toBe(400);
  });

  it('are what a deck says that it has, whatever design it shows, until they are gone', async () => {
    await bring();
    const word: ImportedCard = { ...card(9, '顔', { deck: 'Mine' }), look: undefined };
    await bring([word]);
    const decks = async () => {
      const { body } = await call('get', '?timeZone=UTC');
      return Object.fromEntries((body as StudyOverview).summary.decks.map(({ name, looks }) => [name, looks]));
    };
    expect(await decks()).toEqual({ [DECK]: true, Mine: false });
    await call('patch', `/decks/${await deckId()}`, { settings: { asInAnki: false } });
    expect(await decks()).toEqual({ [DECK]: true, Mine: false });
    await actOnCards(TestDataSource, reader.id, 'remove', WHOLE, { existing: true });
    expect(await decks()).toEqual({ [DECK]: false, Mine: false });
  });

  it('go with our design to a device that keeps its cards, and those of no word do not go', async () => {
    await bring();
    const { body } = await call('post', '/ahead', { locale: 'en', timeZone: 'UTC', reader: reader.id });
    const { cards } = body as { cards: Array<Pick<StudySessionCard, 'key' | 'look'>> };
    expect(cards.map(({ key }) => key).sort()).toEqual([keyOf(TABERU), keyOf(NOMU)].sort());
    expect(cards.map(({ look }) => look)).toEqual([null, null]);
  });

  it('are listed and found by what they say', async () => {
    await bring();
    const list = async (query = ''): Promise<CardPage> => (await call('get', `/cards?filter=all${query}`)).body;
    const all = await list('&sort=reading');
    expect(all.cards.map(({ headword }) => headword)).toEqual(
      expect.arrayContaining(['食べる', '飲む', 'note 1', 'note 2', 'note 3']),
    );
    expect(all.cards.find(({ key }) => key === keyOfNote(3))).toMatchObject({ headword: 'note 3', reading: null });
    expect((await list('&q=note 3')).cards.map(({ key }) => key)).toEqual([keyOfNote(3)]);
    const detail = await call('get', `/cards/detail?key=${encodeURIComponent(keyOfNote(3))}`);
    expect(detail.body).toMatchObject({ card: { look: { data: packed('text 3') } }, scenes: 0 });
  });

  it('have no scenes to ask for, nor another word to be moved to', async () => {
    await bring();
    expect((await call('post', '/scenes', { key: keyOfNote(3), exclude: [] })).status).toBe(400);
    await expect(
      moveCard(TestDataSource, reader.id, keyOfNote(3), { wordId: KAO.id, reading: null }),
    ).rejects.toThrow();
    expect(await editCard(TestDataSource, reader.id, keyOfNote(3), { note: 'mine' })).toBe(true);
  });

  it('are never made by answering one that is not here', async () => {
    const saved = await call('post', '/reviews', { reviews: [{ ...knew(TABERU, now), key: keyOfNote(9) }] });
    expect(saved.body.results).not.toMatchObject([{ status: 'saved' }]);
    expect(await cardsHere()).toEqual([]);
  });
});

describe('the files of its notes', () => {
  it('are asked for once, those of the templates first, and are there by the name that the note gives them', async () => {
    await bring([
      ...deck(),
      card(5, '顔', {
        look: { text: { data: packed('5'), files: [['photo1.png', PNG.length]] } },
        own: { sentence: '顔', picture: ['photo1.png', PNG.length] },
      }),
    ]);
    const files = await missing();
    expect(files.map(([, file, name]) => [file, name])).toEqual([
      [LOOK_FILE, '_font.woff2'],
      ...[1, 2, 3, 4].map((n) => [LOOK_FILE, `photo${n}.png`]),
    ]);
    expect((await sendMissing()).body).toEqual({ saved: 5, full: false });
    expect(await missing()).toEqual([]);
    expect((await call('get', '/files')).body).toMatchObject({ files: 5, bytes: 4 * PNG.length + FONT.length });

    const shown = await inSession(keyOf(TABERU));
    const photo = await fileOf(shown?.look?.pass, 'photo1.png');
    expect(photo.status).toBe(200);
    expect(photo.headers['x-file-type']).toBe('image/png');
    expect((await fileOf(shown?.look?.pass, '_font.woff2')).headers['x-file-type']).toBe('font/woff2');
    expect((await fileOf(shown?.look?.pass, 'nothing.png')).status).toBe(404);
    // Our design shows the same picture, which came only once.
    await call('patch', `/decks/${await deckId()}`, { settings: { asInAnki: false } });
    const [, pass, name = ''] = /^\/d\/([^/]+)\/(.+)$/.exec((await inSession(keyOf(KAO)))?.own?.picture ?? '') ?? [];
    expect((await fileOf(pass, name)).status).toBe(200);
  });

  it('are not sent again with the same deck', async () => {
    await bring();
    await sendMissing();
    await bring();
    expect(await missing()).toEqual([]);
    const { look } = (await inSession(keyOf(TABERU))) ?? {};
    expect((await fileOf(look?.pass, 'photo1.png')).status).toBe(200);
    expect(await rowsOf('StudyLookFile')).toBe(5);
  });

  it('stay behind when the reader wants none, but for what the templates need', async () => {
    await bring(deck(), false);
    expect((await missing()).map(([, , name]) => name)).toEqual(['_font.woff2']);
  });

  it('go when the reader deletes them: the words show ours, and the others go on with their text', async () => {
    await bring();
    await sendMissing();
    expect((await call('delete', '/files')).body).toMatchObject({ files: 1, missing: 0 });
    expect(await cardsHere()).toMatchObject([
      { key: keyOf(TABERU), looks: 0 },
      { key: keyOfNote(1, 1), looks: 1 },
      { key: keyOfNote(2), looks: 1 },
      { key: keyOfNote(3), looks: 1 },
      { key: keyOf(NOMU), looks: 0 },
    ]);
  });

  it('go a month after their cards, and so does what a later import took the place of', async () => {
    const first = await bring();
    await sendMissing();
    await bring();
    await cleanOwn(TestDataSource);
    expect((await cardsHere()).every(({ looks }) => looks === 2)).toBe(true);
    await sql(`UPDATE "StudyBatch" SET updated_at = now() - interval '31 days' WHERE user_id = $1`, [reader.id]);
    await cleanOwn(TestDataSource);
    expect((await cardsHere()).every(({ looks }) => looks === 1)).toBe(true);
    expect(await sql('SELECT 1 FROM "StudyOwnNote" WHERE batch_id = $1', [first])).toEqual([]);
    expect(await rowsOf('StudyLookFile')).toBe(5);

    await deleteDeck(TestDataSource, reader.id, await deckId(), { moveTo: null, lose: false });
    const removed = async (): Promise<CardPage> => (await call('get', '/cards?filter=removed')).body;
    expect((await removed()).total).toBe(5);
    await sql(`UPDATE "StudyCard" SET removed_at = now() - interval '31 days' WHERE user_id = $1`, [reader.id]);
    await cleanOwn(TestDataSource);
    expect(await rowsOf('StudyLookFile')).toBe(0);
    // Of the ones of no word there is nothing left to show.
    expect((await removed()).cards.map(({ headword }) => headword).toSorted()).toEqual(['食べる', '飲む'].toSorted());
  });
});

describe('a file with all of it', () => {
  const exported = async () => (await call('get', '/export?looks=1')).body.cards;

  it('has how each card looked, and brings it back to an account where there is nothing', async () => {
    await bring();
    const cards = await exported();
    expect(cards.map(({ key, word }: { key: string; word: string }) => [key, word])).toEqual([
      [keyOf(TABERU), '食べる'],
      [keyOfNote(1, 1), 'note 1'],
      [keyOfNote(2), 'note 2'],
      [keyOfNote(3), 'note 3'],
      [keyOf(NOMU), '飲む'],
    ]);
    const { type } = cards[3].look;
    expect(cards[3].look).toEqual({
      ...{ type, note: FIRST_NOTE + 3, ord: 0, deck: `${DECK}::1` },
      text: { title: 'note 3', data: packed('text 3'), files: [['photo3.png', PNG.length]] },
    });
    expect((await call('get', `/note-types/${type}`)).body).toEqual(TYPES[0]);
    expect((await call('get', '/export')).body.cards.some((one: object) => 'look' in one)).toBe(false);

    signedIn = other;
    const backup = cards.map((one: ImportedCard & { schedule: { dueAt: number; intervalDays: number } }) => ({
      ...{ key: one.key, word: one.word, state: 'review', dueAt: one.schedule.dueAt, days: 5, reviews: [] },
      ...{ deck: one.deck, look: { ...one.look, type: 0 } },
    }));
    const id = await sendFile(other.id, backup, LOOKUP, { source: 'nadeshiko', types: TYPES });
    expect((await findImport(TestDataSource, other.id, id)).found).toMatchObject({ words: 5, looks: 5, unknown: 0 });
    await bringIn(other.id, id, LOOKUP, { media: true });
    expect((await cardsHere()).map(({ key, text }) => [key, text])).toEqual(
      WHOLE.map((key, i) => [key, packed(`text ${[1, 1, 2, 3, 4][i]}`)]),
    );
    expect(await missing()).toHaveLength(5);
  });

  it('changes nothing of the cards that have a look already', async () => {
    await bring();
    const backup = deck().map((one, i) => ({
      ...{ ...one, key: WHOLE[i] },
      look: one.look && { ...one.look, ...(one.look.text && { text: { ...one.look.text, data: packed('older') } }) },
    }));
    await bringIn(reader.id, await sendFile(reader.id, backup, LOOKUP, { source: 'nadeshiko', types: TYPES }), LOOKUP);
    expect((await cardsHere()).every(({ looks, text }) => looks === 1 && text !== packed('older'))).toBe(true);
    expect(await rowsOf('StudyOwnNote')).toBe(4);
  });

  it('says field by field, in the one of the account, what each note does', async () => {
    const small = (value: object) => `z${deflateRawSync(JSON.stringify(value)).toString('base64')}`;
    const types = [{ name: 'Vocab', data: small({ fields: [{ name: 'Word' }, { name: 'Meaning' }] }) }];
    const says = (data: string) => ({ look: { text: { data } } });
    const cards = [
      card(1, '食べる', says(small({ fields: ['食べる', 'to <b>eat</b>'], tags: 'verb' }))),
      card(2, '飲む', says(packed('nothing that can be read'))),
      // It opens into far more than it seems.
      card(3, '顔', says(small({ fields: ['x'.repeat(11_000_000)] }))),
    ];
    await bringIn(reader.id, await send(cards, types), LOOKUP);
    const { body } = await request(app).get('/v1/user/export');
    expect(body.study.cards[0].inAnki).toEqual({
      ...{ kind: 'Vocab', note: FIRST_NOTE + 1, ord: 0, deck: `${DECK}::1` },
      ...{ fields: { Word: '食べる', Meaning: 'to <b>eat</b>' }, tags: 'verb' },
    });
    expect(body.study.cards.slice(1).some((one: object) => 'inAnki' in one || 'look' in one)).toBe(false);
    expect(body.truncated.study).toBe(true);
  });
});

describe('what the browser sends', () => {
  const start = (types: unknown) => call('post', '/imports', { source: 'anki', cards: 1, types });

  it('is kept without being opened, and what makes no sense is taken as missing', async () => {
    const begun = await start(TYPES);
    expect(begun.status).toBe(201);
    const { look, ...plain } = card(1, '食べる');
    const wrong = [{ note: 0 }, { note: 1.5 }, { type: -1 }, { ord: 'a' }];
    for (const change of [...wrong, {}]) {
      const cards = [{ ...plain, look: { ...look, ...change } }];
      expect((await call('post', `/imports/${begun.body.import.id}/cards`, { from: 0, cards })).status).toBe(200);
      const [row] = await sql(`SELECT data->'look' AS look FROM "StudyImportRow"`);
      if (Object.keys(change).length > 0) expect(row.look).toBeNull();
      else expect(row.look).toEqual({ type: 0, note: FIRST_NOTE + 1, ord: 0, deck: `${DECK}::1` });
    }
    expect(await sql('SELECT note::float8, title, data FROM "StudyOwnNote"')).toEqual([
      { note: FIRST_NOTE + 1, title: 'note 1', data: packed('text 1') },
    ]);
  });

  it.each([
    ['too many kinds', Array.from({ length: MAX_NOTE_TYPES + 1 }, () => TYPES[0])],
    ['one without its templates', [{ name: 'Vocab' }]],
    ['one that is not packed', [{ name: 'Vocab', data: 'plain' }]],
  ])('is refused with %s', async (_, types) => {
    expect((await start(types)).status).toBe(400);
  });

  it('looks as ours do when its note never came, and one of no word is left out', async () => {
    const lost = (n: number, word: string) => card(n, word, { look: { text: undefined } });
    const id = await send([lost(1, '食べる'), lost(2, '〜ば〜ほど'), card(3, '飲む', { look: { type: 7 } })]);
    const { found } = await findImport(TestDataSource, reader.id, id);
    expect(found).toMatchObject({ words: 2, unknown: 1 });
    expect(found?.looks).toBeUndefined();
    await bringIn(reader.id, id, LOOKUP);
    expect(await cardsHere()).toMatchObject([
      { key: keyOf(TABERU), looks: 0 },
      { key: keyOf(NOMU), looks: 0 },
    ]);
  });

  it('has a place in the reading and the number of a card that no word can take', async () => {
    await bring();
    const [row] = await sql(`SELECT word_id, reading FROM "StudyCard" WHERE kind = 4 ORDER BY id LIMIT 1`);
    expect(row).toEqual({ word_id: noteTarget(FIRST_NOTE + 1), reading: noteCard(FIRST_NOTE + 1, 1) });
    await expect(sql(`UPDATE "StudyCard" SET word_id = 5 WHERE kind = 4`)).rejects.toThrow('CHK_study_target');
  });

  it('opens nobody else’s files', async () => {
    await bring();
    await sendMissing();
    const pass = (await inSession(keyOf(TABERU)))?.look?.pass ?? '';
    expect((await fileOf(pass, 'photo1.png')).status).toBe(200);
    expect((await fileOf(`${pass}x`, 'photo1.png')).status).toBe(404);
    signedIn = other;
    const theirs = await bring([card(8, '顔')]);
    expect((await fileOf(lookPassFor(theirs), 'photo8.png')).status).toBe(404);
    await sendMissing();
    expect((await fileOf(lookPassFor(theirs), 'photo8.png')).status).toBe(200);
    expect((await fileOf(lookPassFor(theirs), 'photo1.png')).status).toBe(404);
  });
});
