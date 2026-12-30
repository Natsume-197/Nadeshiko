import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import {
  type ImportedCard,
  type ImportedScene,
  LOOK_FILE,
  MAX_OWN_FILES_BYTES,
  type MissingFile,
  OWN_BATCH_FILES,
  type SentFiles,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { DAY, KAO, keyOf, NOMU, seedTitle, seedWords, TABERU, type SeedWord } from '../helpers/studyFixtures';
import { bringIn, lookupOf, sendFile } from '../services/study/import/files';

const { attribute, folder, parse, pickScenes } = vi.hoisted(() => ({
  attribute: vi.fn(),
  folder: { path: '' },
  parse: vi.fn(),
  pickScenes: vi.fn(),
}));
vi.mock('@config/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@config/config')>();
  const config = Object.defineProperty({ ...actual.config }, 'USER_DICTIONARIES_DIR', { get: () => folder.path });
  return { ...actual, config };
});
vi.mock('@app/services/parser', () => ({ segmentParser: { parse, version: 'test' } }));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  attributeTokensOnDemand: attribute,
}));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));

import { buildApplication } from '@config/application';
import { AppDataSource } from '@config/database';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import type { SlimToken } from '@app/models/Segment';
import { sweepTrash } from '@app/services/anki/deck/files';
import { ownPassFor, passFor } from '@app/services/anki/deck/pass';
import { tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { deleteDeck } from '@app/services/study/deckChanges';
import { loadDecks } from '@app/services/study/decks';
import { cleanOwn } from '@app/services/study/own/files';
import type { StudySessionCard } from '@app/services/study/session';
import { updateStudySettings } from '@app/services/study/settings';
import { undoImport } from '@app/services/study/import/undo';

setupTestSuite();
useRawQueriesAgainstTestDb();

const sql = (query: string, values: unknown[] = []) => TestDataSource.query(query, values);
const bytesOf = (start: string, rest = 'content') => Buffer.from(start + rest, 'latin1');
const PNG = bytesOf('\x89PNG\r\n\x1a\n');
const MP3 = bytesOf('ID3');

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

const WORDS = [TABERU, NOMU, KAO];
const LOOKUP = lookupOf(WORDS.map(({ id, kanji, kana }) => ({ id, text: kanji?.[0] ?? '', kana: kana[0] ?? '' })));
const written = (word: SeedWord) => word.kanji?.[0] ?? '';
const call = (method: 'get' | 'post' | 'patch' | 'delete', path = '', body?: object) =>
  request(app)[method](`/v1/user/study${path}`).send(body);
const missing = async (): Promise<MissingFile[]> => (await call('get', '/files/missing')).body.files;
const here = async () => (await call('get', '/files')).body;

/** A card of another app that waits for today, with what it had there. */
const card = (word: SeedWord, own?: ImportedScene, more: Partial<ImportedCard> = {}): ImportedCard => ({
  word: written(word),
  state: 'review',
  dueAt: now - DAY,
  days: 5,
  reviews: [[now - 6 * DAY, 3, 0, 5]],
  own,
  ...more,
});
const FULL: ImportedScene = {
  sentence: '毎日 食べる よ',
  translation: 'I eat every day',
  picture: ['photo.png', PNG.length],
  sound: ['line.mp3', MP3.length],
  wordSound: ['taberu.mp3', MP3.length],
};
const bring = async (cards: ImportedCard[], media = true): Promise<number> => {
  const id = await sendFile(signedIn.id, cards, LOOKUP);
  await bringIn(signedIn.id, id, LOOKUP, { media });
  return id;
};

const sendRaw = (body: Buffer) =>
  request(app).post('/v1/user/study/files').set('Content-Type', 'application/octet-stream').send(body);
const framed = (line: object, ...files: Buffer[]) =>
  Buffer.concat([Buffer.from(`${JSON.stringify(line)}\n`), ...files]);
const send = (files: ReadonlyArray<[number, number, Buffer]>, from = signedIn.id) => {
  const sent: SentFiles = { reader: from, files: files.map(([id, file, bytes]) => [id, file, bytes.length]) };
  return sendRaw(framed(sent, ...files.map(([, , bytes]) => bytes)));
};
/** All the ones that are missing, as the device that has the file would send them. */
const sendAll = async (contents: Record<string, Buffer> = {}) =>
  send((await missing()).map(([id, file, name]) => [id, file, contents[name] ?? (name.endsWith('.png') ? PNG : MP3)]));

const session = async (): Promise<StudySessionCard[]> => (await call('post', '/session', { have: [] })).body.cards;
const sessionCard = async (word: SeedWord) => {
  const found = (await session()).find(({ key }) => key === keyOf(word));
  if (!found) throw new Error('The card is not in the session');
  return found;
};
const fileAt = (address: string | null | undefined, headers: Record<string, string> = {}) => {
  const [, pass, name] = /^\/d\/([^/]+)\/([^/]+)$/.exec(address ?? '') ?? [];
  return request(app)
    .post('/internal/anki/file')
    .set(headers)
    .send({ pass, name })
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
};
/** The files that are in the private store. */
const stored = () =>
  readdirSync(folder.path, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;

beforeAll(() => {
  folder.path = mkdtempSync(join(tmpdir(), 'own-files-'));
});
afterAll(() => rmSync(folder.path, { recursive: true, force: true }));

beforeEach(async () => {
  rmSync(folder.path, { recursive: true, force: true });
  ({ regular: reader, kevin: other } = (await seedCoreFixtures()).users);
  signedIn = reader;
  now = Date.now();
  // Writing takes a transaction of its own, which here is a point inside the one of the test.
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  await seedWords(WORDS);
  pickScenes.mockReset().mockResolvedValue(new Map());
  // A sentence is its words with a space between them.
  parse.mockReset().mockImplementation(async (sentences: string[]) =>
    sentences.map((sentence) => {
      let b = 0;
      return sentence.split(' ').map((s): Partial<SlimToken> => {
        const token = { s, d: s, r: s, p: '名詞', b, e: b + s.length };
        b = token.e + 1;
        return token;
      });
    }),
  );
  attribute.mockReset().mockImplementation(
    async (tokens: SlimToken[]) =>
      new Map(
        tokens.flatMap((token) => {
          const word = WORDS.find((one) => written(one) === token.s);
          return word ? [[tokenAttributionCacheKey(token), word.id] as const] : [];
        }),
      ),
  );
});

describe('an import with pictures and sounds', () => {
  it('is remembered without them when the reader did not want them', async () => {
    const id = await sendFile(reader.id, [card(TABERU, FULL)], LOOKUP);
    await bringIn(reader.id, id, LOOKUP);

    const { body } = await call('get', '/imports');
    expect(body.imports).toMatchObject([{ found: { words: 1, pictures: 0, sounds: 0, bytes: 0 } }]);
    expect(await missing()).toEqual([]);
  });

  it('says how many would come, and brings them once their bytes are here', async () => {
    const id = await sendFile(reader.id, [card(TABERU, FULL), card(NOMU)], LOOKUP);
    const [found] = await sql(`SELECT summary->'found' AS found FROM "StudyBatch" WHERE id = $1`, [id]);
    expect(found.found).toMatchObject({ pictures: 1, sounds: 2, bytes: PNG.length + 2 * MP3.length });
    await bringIn(reader.id, id, LOOKUP, { media: true });

    expect((await missing()).map(([, file, name, size]) => [file, name, size])).toEqual([
      [0, 'photo.png', PNG.length],
      [1, 'line.mp3', MP3.length],
      [2, 'taberu.mp3', MP3.length],
    ]);
    expect(await here()).toEqual({ files: 0, bytes: 0, missing: 3, limit: MAX_OWN_FILES_BYTES });
    // Until then the card shows a scene, as any other.
    expect(await sessionCard(TABERU)).toMatchObject({ own: null, wordSound: null });

    expect((await sendAll()).body).toEqual({ saved: 3, full: false });
    expect(await here()).toMatchObject({ files: 3, bytes: PNG.length + 2 * MP3.length, missing: 0 });
    pickScenes.mockClear();
    const shown = await sessionCard(TABERU);
    expect(shown).toMatchObject({
      scene: null,
      own: {
        sentence: { content: FULL.sentence, wordTokens: [1] },
        translation: FULL.translation,
        picture: expect.stringMatching(/^\/d\/own\.[\w.-]+\/[0-9a-f-]{36}\.png$/),
        sound: expect.stringMatching(/\.mp3$/),
      },
      wordSound: expect.stringMatching(/\.mp3$/),
    });
    expect(shown.own?.sentence?.tokens?.map((token) => token.s)).toEqual(['毎日', '食べる', 'よ']);
    // Nothing is looked for in our scenes for it.
    const asked = pickScenes.mock.calls.flatMap(([, requests]) => requests as Array<{ key: string }>);
    expect(asked.map(({ key }) => key)).toEqual([keyOf(NOMU)]);

    const picture = await fileAt(shown.own?.picture);
    expect(picture.status).toBe(200);
    expect(picture.headers['x-file-type']).toBe('image/png');
    expect(picture.body).toEqual(PNG);
    const part = await fileAt(shown.own?.sound, { Range: 'bytes=0-2' });
    expect(part.status).toBe(206);
    expect(part.body.toString('latin1')).toBe('ID3');
  });

  it('leaves them out when the reader says so', async () => {
    await bring([card(TABERU, FULL)], false);

    expect(await missing()).toEqual([]);
    expect(await sql('SELECT 1 FROM "StudyOwnScene"')).toEqual([]);
  });

  it('brings them for cards that came without them, and leaves the ones that have theirs', async () => {
    await bring([card(TABERU), card(NOMU, { ...FULL, sentence: '飲む' })]);
    await sendAll();
    const before = await sessionCard(NOMU);
    const again = [card(TABERU, FULL), card(NOMU, { picture: ['another.png', 99] })];
    const id = await sendFile(reader.id, again, LOOKUP);
    const [found] = await sql(`SELECT summary->'found' AS found FROM "StudyBatch" WHERE id = $1`, [id]);
    expect(found.found).toMatchObject({ merged: 2, words: 0, reviews: 0, pictures: 1, sounds: 2 });
    await bringIn(reader.id, id, LOOKUP, { media: true });

    expect((await missing()).map(([, , name]) => name)).toEqual(['photo.png', 'line.mp3', 'taberu.mp3']);
    await sendAll();
    expect((await sessionCard(TABERU)).own?.sentence?.content).toBe(FULL.sentence);
    expect((await sessionCard(NOMU)).own).toEqual(before.own);
  });

  it('brings the ones of another deck for the words of one that is gone, and keeps the same ones', async () => {
    const first = await bring([card(TABERU, FULL), card(NOMU, { ...FULL, sentence: '飲む' })]);
    await sendAll();
    const [deck] = await loadDecks(TestDataSource, reader.id);
    const before = await sessionCard(TABERU);
    await deleteDeck(TestDataSource, reader.id, deck?.id ?? 0, { moveTo: null, lose: false });

    const another: ImportedScene = { sentence: '毎日 飲む', picture: ['another.png', PNG.length] };
    const id = await sendFile(reader.id, [card(TABERU, FULL), card(NOMU, another)], LOOKUP);
    const [found] = await sql(`SELECT summary->'found' AS found FROM "StudyBatch" WHERE id = $1`, [id]);
    expect(found.found).toMatchObject({ back: 2, merged: 0, pictures: 1, sounds: 0, bytes: PNG.length });
    await bringIn(reader.id, id, LOOKUP, { media: true });
    expect((await missing()).map(([, , name]) => name)).toEqual(['another.png']);
    await sendAll();
    const shown = async () => [(await sessionCard(TABERU)).own, (await sessionCard(NOMU)).own];
    const now = await shown();
    expect(now).toMatchObject([
      before.own,
      { sentence: { content: another.sentence }, translation: null, sound: null },
    ]);

    // They are of the last deck, and go with it.
    await undoImport(TestDataSource, reader.id, first);
    expect(await shown()).toEqual(now);
    await undoImport(TestDataSource, reader.id, id);
    await sweepTrash(TestDataSource);
    expect(stored()).toBe(0);
  });

  it('takes them from the file that comes last while none is here', async () => {
    await bring([card(TABERU, FULL)]);
    await bring([card(TABERU, { ...FULL, picture: ['smaller.png', PNG.length] })]);

    expect((await missing()).map(([, , name]) => name)).toEqual(['smaller.png', 'line.mp3', 'taberu.mp3']);
  });

  it('shows our own scene for a card made here, without a file to bring', async () => {
    const [segment] = (await seedTitle(['食べる'])).segments;
    const name = segment?.publicId.toLowerCase();
    await bring([card(TABERU, { sentence: '食べる', picture: [`${name}.webp`, 9], sound: [`${name}.mp3`, 9] })]);

    expect(await missing()).toEqual([]);
    await session();
    expect(pickScenes.mock.calls[0]?.[1]).toEqual([
      expect.objectContaining({ key: keyOf(TABERU), segmentId: segment?.id }),
    ]);
    const { body } = await call('get', '/export');
    expect(body.cards[0].own).toEqual({ picture: [`${segment?.publicId}.webp`, 0] });
  });

  it('is taken back whole, with the files in the store', async () => {
    await bring([card(TABERU)]);
    const id = await bring([card(TABERU, FULL), card(NOMU, { ...FULL, sentence: '飲む' })]);
    await sendAll();
    expect(stored()).toBe(6);

    await undoImport(TestDataSource, reader.id, id);
    await sweepTrash(TestDataSource);

    expect(stored()).toBe(0);
    expect(await here()).toMatchObject({ files: 0, bytes: 0, missing: 0 });
    expect((await session()).map(({ key, own }) => [key, own])).toEqual([[keyOf(TABERU), null]]);
  });
});

describe('the sentence of a card', () => {
  const show = async (own: ImportedScene) => {
    await bring([card(TABERU, { ...FULL, ...own })]);
    await sendAll();
    return (await sessionCard(TABERU)).own?.sentence;
  };

  it('marks the word where it was marked, when it is not found by itself', async () => {
    expect(await show({ sentence: '毎日 食って 寝る', marked: [3, 6] })).toMatchObject({ wordTokens: [1] });
  });

  it('marks the word as it is written, when nothing else says where it is', async () => {
    expect(await show({ sentence: 'もう食べるのをやめる' })).toMatchObject({ wordTokens: [0] });
  });

  it('reads the word as the card does', async () => {
    expect((await show({ sentence: '毎日 食べる' }))?.tokens).toMatchObject([
      { r: '毎日' },
      { r: 'タベル', f: [{ t: '食', r: 'た' }, { t: 'べる' }] },
    ]);
  });

  it('does not take a longer word for it', async () => {
    expect((await show({ sentence: '毎日 食べる人', marked: [3, 6] }))?.tokens?.[1]?.r).toBe('食べる人');
  });

  it('can still be read when it cannot be parsed', async () => {
    parse.mockRejectedValue(new Error('no parser'));

    expect(await show({})).toEqual({ content: FULL.sentence, tokens: null, wordTokens: [] });
  });
});

describe('what the reader wants to see', () => {
  beforeEach(async () => {
    await bring([card(TABERU, FULL)]);
    await sendAll();
  });

  it('is our scenes when they turn their own off', async () => {
    await updateStudySettings(TestDataSource, reader.id, { options: { own: false } });

    expect(await sessionCard(TABERU)).toMatchObject({ own: null, wordSound: null });
  });

  it('is another scene for one card, and back', async () => {
    const [segment] = (await seedTitle(['食べる'])).segments;
    const key = keyOf(TABERU);
    const edit = (body: object) => call('patch', '/cards', { key, ...body });
    expect((await edit({ segment: segment?.publicId, pinned: true })).status).toBe(204);

    // The sound of the word goes with any scene.
    expect(await sessionCard(TABERU)).toMatchObject({ own: null, pinned: true, wordSound: expect.any(String) });
    const { body } = await call('get', `/cards/detail?key=${encodeURIComponent(key)}`);
    expect(body).toMatchObject({ card: { own: null }, own: { translation: FULL.translation } });

    expect((await edit({ own: true })).status).toBe(204);
    expect(await sessionCard(TABERU)).toMatchObject({ own: { translation: FULL.translation }, pinned: false });
    expect((await edit({ own: 'yes' })).status).toBe(400);

    // Another each time, and not always the same one.
    expect((await edit({ own: false, pinned: false })).status).toBe(204);
    expect(await sessionCard(TABERU)).toMatchObject({ own: null, pinned: false });
  });

  it('is nothing of their own once they delete it all', async () => {
    const { body } = await call('delete', '/files', { reader: reader.id });
    await sweepTrash(TestDataSource);

    expect(body).toMatchObject({ files: 0, missing: 0 });
    expect(stored()).toBe(0);
    expect((await sessionCard(TABERU)).own).toBeNull();
  });

  it('is kept a month for a card they delete', async () => {
    await sql(`UPDATE "StudyCard" SET removed_at = now() - interval '29 days'`);
    await cleanOwn(TestDataSource);
    expect(await here()).toMatchObject({ files: 3 });

    await sql(`UPDATE "StudyCard" SET removed_at = now() - interval '31 days'`);
    await cleanOwn(TestDataSource);
    expect(await here()).toMatchObject({ files: 0 });
  });
});

describe('sending the files', () => {
  let picture: MissingFile;
  beforeEach(async () => {
    await bring([card(TABERU, FULL)]);
    picture = (await missing())[0] as MissingFile;
  });

  it('takes no page and no drawing that can run something, whatever it is called', async () => {
    const [id] = picture;
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    const page = Buffer.from('<html><script>alert(1)</script></html>');

    expect((await send([[id, 0, svg]])).body).toEqual({ saved: 0, full: false });
    expect((await send([[id, 1, PNG]])).body).toEqual({ saved: 0, full: false });
    // A sound may begin in its own way, but it is served as a sound and nothing else.
    expect((await send([[id, 2, page]])).body).toEqual({ saved: 1, full: false });
    expect((await fileAt((await sessionCard(TABERU)).wordSound)).headers['x-file-type']).toBe('audio/mpeg');
    // And the others are not asked for again.
    expect(await missing()).toEqual([]);
  });

  it('keeps nothing of one that comes empty, as the browser sends the ones it cannot use', async () => {
    const [id] = picture;
    const none = Buffer.alloc(0);

    const { body } = await send([
      [id, 0, none],
      [id, 1, none],
      [id, 2, MP3],
    ]);

    expect(body).toEqual({ saved: 1, full: false });
    expect(await sessionCard(TABERU)).toMatchObject({ own: null, wordSound: expect.stringMatching(/\.mp3$/) });
    expect(await missing()).toEqual([]);
  });

  it('keeps each one once, and only for cards of the reader', async () => {
    const [id] = picture;
    expect((await send([[id, 0, PNG]])).body).toEqual({ saved: 1, full: false });
    expect((await send([[id, 0, PNG]])).body).toEqual({ saved: 0, full: false });

    signedIn = other;
    expect(await missing()).toEqual([]);
    expect((await send([[id, 1, MP3]])).body).toEqual({ saved: 0, full: false });
    expect(stored()).toBe(1);
  });

  it('refuses the ones of a page left open by somebody else', async () => {
    expect((await send([[picture[0], 0, PNG]], other.id)).status).toBe(403);
    expect((await call('delete', '/files', { reader: other.id })).status).toBe(403);
  });

  it('stops when there is no more room', async () => {
    // All but ten bytes, in rows of what the column can say.
    await sql(
      `INSERT INTO "StudyOwnFile" (card_id, file, user_id, name, size, bytes, type, key)
       SELECT $1, n, $2, 'big.mp3', 0, $3, 'audio/mpeg', 'own/big' || n FROM generate_series(11, 15) n`,
      [picture[0], reader.id, MAX_OWN_FILES_BYTES / 5 - 2],
    );

    expect((await sendAll()).body).toEqual({ saved: 1, full: true });
    expect(await here()).toMatchObject({ files: 6, bytes: MAX_OWN_FILES_BYTES, missing: 2 });
  });

  it('refuses what is not a line and its files', async () => {
    const [id] = picture;
    const line = (files: unknown) => ({ reader: reader.id, files });
    for (const body of [
      Buffer.from('nothing'),
      framed(line('all')),
      framed(line([[id, 0, 5]]), PNG),
      framed(line([[id, LOOK_FILE + 1, PNG.length]]), PNG),
      framed(line([[id, -1, PNG.length]]), PNG),
      framed(
        line([
          [id, 0, PNG.length],
          [id, 0, PNG.length],
        ]),
        PNG,
        PNG,
      ),
      framed(line([[id, 0, 10_000_001]]), PNG),
      framed(line(Array.from({ length: OWN_BATCH_FILES + 1 }, (_, n) => [n, 0, 0]))),
    ]) {
      expect((await sendRaw(body)).status).toBe(400);
    }
  });

  it('forgets the ones that will not come', async () => {
    const [id] = picture;
    await send([[id, 1, MP3]]);

    expect((await call('delete', '/files?missing=1', { reader: reader.id })).body).toMatchObject({
      files: 1,
      missing: 0,
    });
    expect((await sessionCard(TABERU)).own).toMatchObject({ picture: null, sound: expect.any(String) });
  });
});

describe('the address of a file', () => {
  it('opens only what is of that reader, for a week', async () => {
    await bring([card(TABERU, FULL)]);
    await sendAll();
    const address = (await sessionCard(TABERU)).own?.picture ?? '';
    const name = address.split('/').at(-1);
    const week = 7 * DAY;

    expect((await fileAt(`/d/${ownPassFor(other.id)}/${name}`)).status).toBe(404);
    // The number of a deck is not that of a reader.
    expect((await fileAt(`/d/${passFor(reader.id)}/${name}`)).status).toBe(404);
    expect((await fileAt(`/d/${passFor(reader.id).replace(/^/, 'own.')}/${name}`)).status).toBe(404);
    expect((await fileAt(`/d/${ownPassFor(reader.id, now - week)}/${name}`)).status).toBe(200);
    expect((await fileAt(`/d/${ownPassFor(reader.id, now - week - DAY)}/${name}`)).status).toBe(404);
  });
});

describe('the file of an import', () => {
  it('can say anything', async () => {
    const read = async (own: unknown) => {
      const { body } = await call('post', '/imports', { source: 'anki', cards: 1 });
      const sent = await call('post', `/imports/${body.import.id}/cards`, {
        from: 0,
        cards: [{ word: '食べる', state: 'new', own }],
      });
      expect(sent.status).toBe(200);
      const [row] = await sql(`SELECT data->'own' AS own FROM "StudyImportRow" WHERE batch_id = $1`, [body.import.id]);
      return row.own;
    };

    expect(await read('own')).toBeNull();
    expect(await read({ sentence: 'only a sentence' })).toBeNull();
    expect(await read({ picture: ['../../etc/passwd', 3] })).toBeNull();
    expect(await read({ sound: ['long.mp3', 10_000_001] })).toBeNull();
    expect(await read({ picture: ['big.png', 30_000_000] })).toEqual({ picture: ['big.png', 30_000_000] });
    expect(await read({ sentence: ' abc ', marked: [0, 2], sound: ['a.mp3', -1] })).toEqual({
      sentence: 'abc',
      sound: ['a.mp3', 0],
    });
    expect(await read({ sentence: 'abc', marked: [1, 9], sound: ['a.mp3', 5] })).toEqual({
      sentence: 'abc',
      sound: ['a.mp3', 5],
    });
    expect(await read({ sentence: 'abc', marked: [1, 3], sound: ['a.mp3', 5] })).toEqual({
      sentence: 'abc',
      marked: [1, 3],
      sound: ['a.mp3', 5],
    });
  });
});
