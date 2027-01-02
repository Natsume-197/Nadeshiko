import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usualWeights } from '@brigadasos/nadeshiko-shared/fsrs';
import { applyReview } from '@brigadasos/nadeshiko-shared/study';
import { User } from '@app/models';
import { seedCoreFixtures } from '../fixtures/core';
import { request } from '../helpers/http';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';
import { DAY, failed, KAO, keyOf, knew, MINUTE, NOMU, seedTitle, seedWords, TABERU } from '../helpers/studyFixtures';

const { attribute, pickScenes, requestStudyVocabulary, search, summaryFails } = vi.hoisted(() => ({
  summaryFails: { now: false },
  attribute: vi.fn(),
  pickScenes: vi.fn(),
  requestStudyVocabulary: vi.fn(),
  search: vi.fn(),
}));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));
vi.mock('@app/services/study/summary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@app/services/study/summary')>();
  const studySummary: typeof actual.studySummary = (...args) =>
    summaryFails.now ? Promise.reject(new Error('the base is busy')) : actual.studySummary(...args);
  return { ...actual, studySummary };
});
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  attributeTokensOnDemand: attribute,
}));
vi.mock('@app/workers/studyVocabularyQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/studyVocabularyQueue')>()),
  requestStudyVocabulary,
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));

import { AppDataSource } from '@config/database';
import { buildApplication } from '@config/application';
import { router } from '@config/routes';
import { AuthType } from '@app/models/ApiPermission';
import { tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { resetStudySourceCaches } from '@app/services/study/sources';
import { vocabularyProfileCache } from '@app/services/vocabulary/profileCache';
import { getCachedUserVocabulary } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { resetWordSetCache } from '@app/services/vocabulary/wordSets';

setupTestSuite();
useRawQueriesAgainstTestDb();

let reader: User;
let signedIn: User | null;

const app = buildApplication({
  rateLimit: false,
  beforeRoutes: [
    (req, _res, next) => {
      if (signedIn) {
        req.user = signedIn;
        req.auth = { type: AuthType.SESSION } as never;
      }
      next();
    },
  ],
  mountRoutes: (instance) => {
    instance.use('/', router);
  },
});

const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path = '', body?: unknown) =>
  request(app)
    [method](`/v1/user/study${path}`)
    .send(body as object);

beforeEach(async () => {
  vi.spyOn(AppDataSource, 'transaction').mockImplementation(((run: Parameters<typeof TestDataSource.transaction>[0]) =>
    TestDataSource.transaction(run as never)) as never);
  pickScenes.mockReset().mockResolvedValue(new Map());
  requestStudyVocabulary.mockReset().mockResolvedValue(undefined);
  search.mockReset().mockResolvedValue({ aggregations: {} });
  resetStudySourceCaches();
  resetWordSetCache();
  reader = (await seedCoreFixtures()).users.regular;
  signedIn = reader;
  await seedWords([TABERU, NOMU, KAO]);
});

describe('the most sources there can be', () => {
  it('is higher with Plus, in a new deck and in one of theirs', async () => {
    const { media } = await seedTitle();
    const { id } = (await call('post', '/decks', { name: 'Shows' })).body;
    await TestDataSource.query(
      `INSERT INTO "StudySource" (user_id, deck_id, kind, position, media_id, episode)
       SELECT $1, $2, 'episode', n, $3, n FROM generate_series(101, 150) n`,
      [reader.id, id, media.id],
    );
    const sources = [{ kind: 'media', media: media.publicId }];
    const add = async () => [
      (await call('post', '/decks', { name: 'More', sources })).status,
      (await call('post', `/decks/${id}/sources`, { sources })).status,
    ];
    for (const [tierId, status] of [
      ['free', 400],
      ['plus', 201],
    ] as const) {
      await User.update(reader.id, { tierId });
      await reader.reload();
      expect(await add(), tierId).toEqual([status, status]);
    }
  });
});

describe('who can study', () => {
  it.each([
    ['get', ''],
    ['post', '/session'],
    ['post', '/ahead'],
    ['post', '/reviews'],
    ['post', '/undo'],
    ['post', '/finish'],
    ['patch', '/settings'],
    ['post', '/more'],
    ['post', '/decks'],
    ['put', '/decks'],
    ['delete', '/history'],
    ['post', '/history/restore'],
    ['patch', '/decks/1'],
    ['delete', '/decks/1'],
    ['post', '/decks/1/restore'],
    ['post', '/decks/1/sources'],
    ['put', '/decks/1/sources'],
    ['post', '/sources/count'],
    ['patch', '/sources/1'],
    ['delete', '/sources/1'],
    ['post', '/sources/1/restore'],
    ['post', '/cards'],
    ['patch', '/cards'],
    ['post', '/cards/actions'],
    ['post', '/scenes'],
    ['get', '/sentence?segment=abc'],
    ['get', '/export'],
    ['get', '/sample'],
    ['get', '/listen'],
  ] as const)('%s %s needs a session', async (method, path) => {
    signedIn = null;

    expect((await call(method, path)).status).toBe(401);
  });
});

describe('a request of a reader', () => {
  /** They hold a whole delivery in memory, or keep the parser busy for a second or two. */
  const CAPPED = ['/texts/:id', '/files'];

  it('is never refused because others are asking at the same time', () => {
    const capped = router.stack
      .filter(({ route }) => String(route?.path).startsWith('/v1/user/study'))
      .filter(({ route }) => route?.stack.some(({ handle }) => 'inFlight' in handle))
      .map(({ route }) => String(route?.path).replace('/v1/user/study', ''));

    expect(capped).toEqual(CAPPED);
  });
});

describe('a first session', () => {
  it('goes from an empty account to the first word learned', async () => {
    search.mockResolvedValue({ aggregations: { words: { buckets: [{ key: TABERU.id, doc_count: 9 }] } } });
    await TestDataSource.query(`DELETE FROM "WordSet"`);
    await TestDataSource.query(
      `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ('jlpt-n5', 'N5', '{}', $1::int[], 1)`,
      [[TABERU.id]],
    );

    const empty = await call('get', '?timeZone=America/Bogota');
    expect(empty.body).toMatchObject({ settings: { started: false }, summary: { cards: 0, decks: [] } });

    expect((await call('patch', '/settings', { newPerDay: 5, timeZone: 'America/Bogota' })).status).toBe(200);
    const made = await call('post', '/decks', { name: 'Beginner', sources: [{ kind: 'word_set', list: 'jlpt-n5' }] });
    expect(made).toMatchObject({ status: 201, body: { id: expect.any(Number) } });

    const session = await call('post', '/session', { have: [], timeZone: 'America/Bogota', locale: 'es' });
    expect(session.status).toBe(200);
    expect(session.body).toMatchObject({
      cards: [{ key: keyOf(TABERU), word: { headword: '食べる' }, schedule: { state: 'new' }, deck: made.body.id }],
      counts: { due: 0, newLeft: 1 },
      rules: { timeZone: 'America/Bogota', retention: 0.9 },
    });

    const { deck, source } = session.body.cards[0];
    const answer = { ...knew(TABERU, Date.now()), deck, source };
    const saved = await call('post', '/reviews', { reviews: [answer] });
    expect(saved.body.results).toMatchObject([{ status: 'saved', schedule: { state: 'review' } }]);
    expect(requestStudyVocabulary).toHaveBeenCalledWith(reader.id);

    const undone = await call('post', '/undo', { clientId: answer.clientId });
    expect(undone.body.undone).toMatchObject({ key: keyOf(TABERU), schedule: { state: 'new' } });

    const end = await call('post', '/finish', {});
    expect(end.body.summary).toMatchObject({
      today: { answers: 0 },
      cards: 1,
      decks: [{ id: deck, name: 'Beginner', today: { fresh: 1, learning: 0, due: 0 }, sources: [{ id: source }] }],
    });
  });
});

describe('more words for today', () => {
  it('come to the deck that has them, and not to the ones made after', async () => {
    await TestDataSource.query(`DELETE FROM "WordSet"`);
    await TestDataSource.query(
      `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count)
       VALUES ('jlpt-n5', 'N5', '{}', $1::int[], 2), ('jlpt-n4', 'N4', '{}', $2::int[], 1)`,
      [[TABERU.id, NOMU.id], [KAO.id]],
    );
    await call('patch', '/settings', { newPerDay: 0, timeZone: 'America/Bogota' });
    const make = async (list: string) =>
      (await call('post', '/decks', { name: list, sources: [{ kind: 'word_set', list }] })).body.id;
    const id = await make('jlpt-n5');

    const { status, body } = await call('post', '/more', { count: 5, timeZone: 'America/Bogota' });
    expect(status).toBe(200);
    expect(body.settings.options.extraNew).toEqual({ day: expect.any(Number), decks: { [id]: 2 } });
    await make('jlpt-n4');
    const { decks } = (await call('get', '?timeZone=America/Bogota')).body.summary;
    expect(decks.map(({ name, today }: { name: string; today: { fresh: number } }) => [name, today.fresh])).toEqual([
      ['jlpt-n4', 0],
      ['jlpt-n5', 2],
    ]);
  });
});

describe('a deck of kana', () => {
  it('keeps its pairs whole, and turns down what is not kana', async () => {
    const kana = (characters: string, more = {}) => ({
      kind: 'kanji',
      kanji: { name: 'Hiragana', unit: 'kana', characters, skill: 'recognition', ...more },
    });
    for (const wrong of [kana('食べ'), kana('ーっ'), kana('あ', { skill: 'all' })]) {
      expect((await call('post', '/decks', { name: 'Bad', sources: [wrong] })).status).toBe(400);
    }
    const made = await call('post', '/decks', { name: 'Kana', sources: [kana('きゃきゅきゃ')] });
    expect(made.status).toBe(201);
    const session = await call('post', '/session', { have: [], locale: 'en' });
    expect(session.body.cards.map((card: { key: string }) => card.key)).toEqual([
      'kana:きゃ:recognition',
      'kana:きゅ:recognition',
    ]);

    // It counts its kana, and can have them written too, which a list of words cannot.
    const sources = async () => (await call('get', '')).body.summary.decks[0].sources;
    const [course] = await sources();
    expect(course).toMatchObject({ kana: { learned: 0, total: 2 }, kanji: { skill: 'recognition' } });
    const { deck, source, key } = session.body.cards[0];
    const answer = { ...knew(TABERU, Date.now()), key, deck, source };
    expect((await call('post', '/reviews', { reviews: [answer] })).body.results).toMatchObject([{ status: 'saved' }]);
    expect((await call('patch', `/sources/${course.id}`, { skill: 'loud' })).status).toBe(400);
    expect((await call('patch', `/sources/${course.id}`, { skill: 'both' })).status).toBe(204);
    expect(await sources()).toMatchObject([
      { kana: { learned: 1, total: 2 }, kanji: { name: 'Hiragana', skill: 'both' } },
    ]);
    const next = await call('post', '/session', { have: [], locale: 'en' });
    expect(next.body.cards.map((card: { key: string }) => card.key)).toEqual(
      expect.arrayContaining(['kana:きゃ:writing', 'kana:きゅ:writing']),
    );
    const list = await call('post', `/decks/${made.body.id}/sources`, {
      sources: [{ kind: 'word_set', list: 'jlpt-n5' }],
    });
    expect((await call('patch', `/sources/${list.body.ids[0]}`, { skill: 'both' })).status).toBe(404);
  });
});

it('a session brings the cards that its page asks for beforehand, and does not deal the ones it has apart', async () => {
  await TestDataSource.query(
    `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count) VALUES ('jlpt-n5', 'N5', '{}', $1::int[], 3)
     ON CONFLICT (slug) DO UPDATE SET word_ids = EXCLUDED.word_ids, word_count = 3`,
    [[TABERU.id, NOMU.id, KAO.id]],
  );
  await call('post', '/decks', {
    name: 'N5',
    sources: [{ kind: 'word_set', list: 'jlpt-n5' }],
    settings: { newPerDay: 1 },
  });
  const deal = async (body: object) => (await call('post', '/session', { have: [], locale: 'en', ...body })).body;
  const keys = (cards: Array<{ key: string }>) => cards.map((card) => card.key);

  const first = await deal({ reserve: 2 });
  expect(first).toMatchObject({ cards: [{}], reserve: [{}, {}], soon: [], more: 0 });
  const [known = '', spare = ''] = [...keys(first.cards), ...keys(first.reserve)];
  const next = await deal({ apart: [known, spare] });
  expect(keys(next.cards)).toEqual([keys(first.reserve)[1]]);
  expect(await deal({ limit: 0 })).toMatchObject({ cards: [], more: 1 });
});

describe('a reader who starts with a Study button', () => {
  it('has their reviews on their own clock from the first answer', async () => {
    await call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word' });
    const session = await call('post', '/session', { have: [], timeZone: 'Asia/Tokyo' });
    expect(session.body).toMatchObject({
      cards: [{ key: keyOf(TABERU) }],
      settings: { started: true, timeZone: 'Asia/Tokyo', newPerDay: 10 },
      rules: { timeZone: 'Asia/Tokyo' },
    });

    const saved = await call('post', '/reviews', { reviews: [knew(TABERU, Date.now())] });

    // Four in the morning in Tokyo, when the study day begins there.
    expect(new Date(saved.body.results[0].schedule.dueAt).toISOString()).toMatch(/T19:00:00.000Z$/);
  });

  it('is still asked what to study while there is nothing to review', async () => {
    const session = await call('post', '/session', { have: [], timeZone: 'Asia/Tokyo' });
    expect(session.body).toMatchObject({ cards: [], settings: { started: false } });

    expect((await call('get', '?timeZone=Asia/Tokyo')).body.settings).toMatchObject({ started: false });
  });
});

describe('a reader who chooses FSRS-7', () => {
  it('has on the page the same card as the server, answer after answer', async () => {
    expect((await call('patch', '/settings', { options: { fsrs: 7 } })).status).toBe(200);
    await call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word' });
    const { body } = await call('post', '/session', { have: [], timeZone: 'America/Bogota' });
    expect(body).toMatchObject({ settings: { weights: null, options: { fsrs: 7 } }, cards: [{ key: keyOf(TABERU) }] });
    expect(body.rules.weights).toEqual(usualWeights(7));

    const now = Date.now();
    let onPage = body.cards[0].schedule;
    for (const answer of [
      knew(TABERU, now - 30 * DAY),
      failed(TABERU, now - 20 * DAY),
      knew(TABERU, now - 20 * DAY + 11 * MINUTE),
      knew(TABERU, now),
    ]) {
      onPage = applyReview(onPage, answer.rating, answer.reviewedAt, { rules: body.rules, seed: keyOf(TABERU) });
      const saved = await call('post', '/reviews', { reviews: [answer] });
      expect(saved.body.results).toMatchObject([{ status: 'saved', schedule: onPage }]);
    }
    expect(onPage.traces).toEqual({ slow: expect.any(Number), fast: expect.any(Number) });
  });
});

describe('a device that keeps the cards of the next days', () => {
  it('gets them whole, each with the day it can be shown from, and what it needs to go on alone', async () => {
    await call('post', '/cards', { words: [{ wordId: TABERU.id }, { wordId: NOMU.id }], from: 'word' });
    await call('patch', '/settings', { newPerDay: 1, timeZone: 'America/Bogota' });

    const { status, body } = await call('post', '/ahead', { timeZone: 'America/Bogota', locale: 'es' });

    expect(status).toBe(200);
    const { today } = body;
    const { deck } = body.cards[0];
    expect(body).toMatchObject({
      days: [
        { day: today, rooms: {}, fresh: { [deck]: 1 } },
        { day: today + 1, rooms: {}, fresh: { [deck]: 1 } },
        { day: today + 2, rooms: {}, fresh: {} },
      ],
      decks: [],
      settings: { newPerDay: 1 },
      rules: { timeZone: 'America/Bogota', retention: 0.9 },
      load: expect.any(Array),
    });
    expect(body.cards.map((card: { key: string; day: number }) => [card.key, card.day])).toEqual([
      [keyOf(TABERU), today],
      [keyOf(NOMU), today + 1],
    ]);
    expect(body.cards[0]).toMatchObject({ word: { headword: '食べる' }, schedule: { state: 'new' } });
    expect(Math.abs(body.now - Date.now())).toBeLessThan(5000);
  });
});

describe('a page left open while someone else signs in', () => {
  it('cannot save, take back or finish anything in the new account', async () => {
    const mine = knew(TABERU, Date.now());
    await call('post', '/reviews', { reviews: [mine] });
    const opened = reader.id + 1;

    const refused = [
      await call('post', '/reviews', { reader: opened, reviews: [knew(NOMU, Date.now())] }),
      await call('post', '/undo', { reader: opened, clientId: mine.clientId }),
      await call('post', '/finish', { reader: opened }),
    ];

    expect(refused.map((res) => res.status)).toEqual([403, 403, 403]);
    const rows = await TestDataSource.query(`SELECT client_id, undone_at FROM "StudyReview" WHERE user_id = $1`, [
      reader.id,
    ]);
    expect(rows).toEqual([{ client_id: mine.clientId, undone_at: null }]);
    const profile = await TestDataSource.query(`SELECT 1 FROM "UserVocabularySource" WHERE user_id = $1`, [reader.id]);
    expect(profile).toEqual([]);
  });

  it('cannot change what the new account studies', async () => {
    const opened = reader.id + 1;
    const refused = [
      await call('patch', '/settings', { reader: opened, newPerDay: 33 }),
      await call('post', '/decks', { reader: opened, name: 'Mine' }),
      await call('post', '/cards', { reader: opened, words: [{ wordId: TABERU.id }], from: 'word' }),
    ];

    expect(refused.map((res) => res.status)).toEqual([403, 403, 403]);
    const { settings, summary } = (await call('get', '')).body;
    expect(settings.started).toBe(false);
    expect(summary).toMatchObject({ cards: 0, decks: [] });
  });

  it('is not given the cards of the new account', async () => {
    for (const path of ['/session', '/ahead']) {
      expect((await call('post', path, { reader: reader.id + 1 })).status).toBe(403);
      expect((await call('post', path, { reader: reader.id })).status).toBe(200);
    }
  });

  it('goes on as usual when it is still the same reader', async () => {
    const mine = knew(TABERU, Date.now());

    expect((await call('post', '/reviews', { reader: reader.id, reviews: [mine] })).status).toBe(200);
    expect((await call('post', '/undo', { reader: reader.id, clientId: mine.clientId })).status).toBe(200);
    expect((await call('post', '/finish', { reader: reader.id })).status).toBe(200);
    const { settings } = (await call('patch', '/settings', { reader: reader.id, newPerDay: 7 })).body;
    expect(settings).toMatchObject({ started: true, newPerDay: 7 });
  });
});

describe('answers', () => {
  const valid = () => ({ ...knew(TABERU, Date.now()), segment: null });

  it.each([
    ['an id that is not one', { clientId: 'x' }],
    ['a card that is not one', { key: 'taberu' }],
    ['a button that does not exist', { rating: 5 }],
    ['a date that is not one', { reviewedAt: 'today' }],
    ['a date from another era', { reviewedAt: 0 }],
    ['a scene that is not one', { segment: '../x' }],
  ])('with %s are refused', async (_, wrong) => {
    expect((await call('post', '/reviews', { reviews: [{ ...valid(), ...wrong }] })).status).toBe(400);
  });

  it('come in batches of up to 100', async () => {
    const reviews = Array.from({ length: 101 }, valid);

    expect((await call('post', '/reviews', { reviews })).status).toBe(400);
    expect((await call('post', '/reviews', { reviews: [] })).status).toBe(400);
  });

  it('remember which scene was shown', async () => {
    const { segments } = await seedTitle(['食べる']);

    await call('post', '/reviews', { reviews: [{ ...valid(), segment: segments[0]?.publicId }] });

    const rows = await TestDataSource.query(`SELECT segment_id FROM "StudyReview" WHERE user_id = $1`, [reader.id]);
    expect(rows).toEqual([{ segment_id: segments[0]?.id }]);
  });
});

describe('the start page, with each thing done to a card', () => {
  const home = async () => (await call('get', '?home=1')).body;
  beforeEach(async () => {
    const words = [TABERU, NOMU, KAO].map(({ id }) => ({ wordId: id }));
    expect((await call('post', '/cards', { words, from: 'word' })).status).toBe(201);
  });

  it('has all that it shows', async () => {
    const { settings, summary } = (await call('get')).body;
    const calendar = (await call('get', '/stats/calendar')).body;
    const anki = (await request(app).get('/v1/user/anki/deck')).body;
    expect(await home()).toEqual({ settings, summary, calendar, anki });
    await call('patch', '/settings', { options: { calendar: false, forecast: false } });
    expect((await home()).calendar).toBeNull();
  });

  it('comes as it is after it, when the page asks', async () => {
    const mine = knew(TABERU, Date.now());
    const seen = [];
    for (const [path, body] of [
      ['/reviews', { reviews: [mine] }],
      ['/cards/actions', { action: 'suspend', keys: [keyOf(NOMU)] }],
      ['/undo', { clientId: mine.clientId }],
    ] as const) {
      const saved = await call('post', path, { ...body, home: true });
      expect(saved.status).toBe(200);
      expect(saved.body.home, path).toEqual(await home());
      const { today, counts } = saved.body.home.summary;
      seen.push([today.answers, counts.newLeft]);
    }
    expect(seen).toEqual([
      [1, 2],
      [1, 1],
      [0, 2],
    ]);
  });

  it('does not come unasked, and what was done is saved also when it cannot be said', async () => {
    expect((await call('post', '/reviews', { reviews: [knew(TABERU, Date.now())] })).body).not.toHaveProperty('home');
    summaryFails.now = true;
    const saved = await call('post', '/reviews', { reviews: [knew(NOMU, Date.now())], home: true });
    summaryFails.now = false;
    expect([saved.status, saved.body.results[0].status, saved.body.home]).toEqual([200, 'saved', undefined]);
    expect((await home()).summary.today.answers).toBe(2);
  });
});

describe('saving words', () => {
  it('keeps them in the deck they ask for, or in one of their own words', async () => {
    const decks = async () =>
      (await call('get')).body.summary.decks.map(({ name, cards }: { name: string; cards: number }) => [name, cards]);
    const save = (word: { id: number }, more: object) =>
      call('post', '/cards', { words: [{ wordId: word.id }], from: 'word', ...more });

    const first = await save(TABERU, { name: 'Mis palabras' });
    expect(first.body.deck).toEqual({ id: expect.any(Number), name: 'Mis palabras' });
    // The name is only for the first time.
    expect((await save(NOMU, { name: 'My words' })).body.deck).toEqual(first.body.deck);
    const { id } = (await call('post', '/decks', { name: 'Kitchen' })).body;
    expect((await save(KAO, { deck: id })).body.deck).toEqual({ id, name: 'Kitchen' });

    expect(await decks()).toEqual([
      ['Kitchen', 1],
      ['Mis palabras', 2],
    ]);
    expect((await save(KAO, { deck: id + 999 })).status).toBe(404);
    expect((await save(KAO, { deck: 'x' })).status).toBe(400);
  });

  it('answers with the card of each word and says which ones were new', async () => {
    const { segments } = await seedTitle(['食べる']);
    const words = [{ wordId: TABERU.id, reading: 'タベル', segment: segments[0]?.publicId }, { wordId: NOMU.id }];

    const first = await call('post', '/cards', { words, from: 'scene' });
    const again = await call('post', '/cards', { words: words.slice(0, 1), from: 'word' });

    expect(first.status).toBe(201);
    expect(first.body.cards).toEqual([
      { wordId: TABERU.id, key: keyOf(TABERU), added: true },
      { wordId: NOMU.id, key: keyOf(NOMU), added: true },
    ]);
    expect(again.body.cards).toEqual([{ wordId: TABERU.id, key: keyOf(TABERU), added: false }]);
    const states = await request(app).get(`/v1/user/vocabulary/states?ids=${TABERU.id},${KAO.id}`);
    expect(states.body.states[TABERU.id].card).toBe(keyOf(TABERU));
    expect(states.body.states[KAO.id]).not.toHaveProperty('card');
  });

  it('saves 私 as the わたし the actors say, not the わたくし our parser reads', async () => {
    await seedWords([
      { id: 2842390, kanji: ['私'], kana: ['わたくし'] },
      { id: 1311110, kanji: ['私'], kana: ['わたし'] },
    ]);

    const saved = await call('post', '/cards', { words: [{ wordId: 2842390, reading: 'わたくし' }], from: 'word' });

    expect(saved.body.cards).toEqual([{ wordId: 2842390, key: '1311110:わたし:reading', added: true }]);
    const states = await request(app).get('/v1/user/vocabulary/states?ids=2842390');
    expect(states.body.states[2842390].card).toBe('1311110:わたし:reading');
  });

  it('refuses a word that does not exist or an unknown place', async () => {
    expect((await call('post', '/cards', { words: [{ wordId: 999_999_999 }], from: 'word' })).status).toBe(404);
    expect((await call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'moon' })).status).toBe(400);
    expect((await call('post', '/cards', { words: [{ wordId: 'x' }], from: 'word' })).status).toBe(400);
  });
});

describe('the words of a sentence', () => {
  const token = (d: string, r: string, b: number, pt: string) => ({ s: d, d, r, b, e: b + d.length, p: '名詞', pt });

  it('come in the order they are said, once each, with the ones already studied and known', async () => {
    const { segments } = await seedTitle(['飲む顔、食べる顔']);
    await call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word' });
    await request(app).put(`/v1/user/vocabulary/marks/${KAO.id}`).send({ state: 'known' });
    const tokens = [
      token('飲む', 'ノム', 0, 'verb'),
      token('顔', 'カオ', 2, 'noun'),
      token('食べる', 'タベル', 4, 'verb'),
      token('顔', 'カオ', 7, 'noun'),
      token('無い言葉', 'ナイコトバ', 8, 'noun'),
    ];
    search.mockResolvedValue({ hits: { hits: [{ _id: String(segments[0]?.id), _source: { tokens } }] } });
    const idOf: Record<string, number> = { 飲む: NOMU.id, 顔: KAO.id, 食べる: TABERU.id };
    attribute.mockResolvedValue(new Map(tokens.map((t) => [tokenAttributionCacheKey(t), idOf[t.d] ?? null])));

    const found = await call('get', `/sentence?segment=${segments[0]?.publicId}`);

    expect(found.status).toBe(200);
    expect(found.body.words).toMatchObject([
      { wordId: NOMU.id, headword: '飲む', reading: 'のむ', gloss: 'to drink', b: 0, e: 2, known: false, key: null },
      { wordId: KAO.id, headword: '顔', b: 2, e: 3, known: true, key: null },
      { wordId: TABERU.id, headword: '食べる', b: 4, e: 7, known: false, key: keyOf(TABERU) },
    ]);

    // A paused word can be chosen: studying it again brings it back.
    await call('post', '/cards/actions', { action: 'suspend', keys: [keyOf(TABERU)] });
    const later = await call('get', `/sentence?segment=${segments[0]?.publicId}`);
    expect(later.body.words[2]).toMatchObject({ wordId: TABERU.id, key: null });
  });

  it('refuses a sentence that is not there', async () => {
    search.mockResolvedValue({ hits: { hits: [] } });

    expect((await call('get', '/sentence?segment=nothere')).status).toBe(404);
    expect((await call('get', '/sentence')).status).toBe(400);
  });
});

describe('changing cards', () => {
  /** What the site says about the words' cards: their key, and whether they are paused. */
  const cardStates = async (...words: Array<{ id: number }>) => {
    const ids = words.map((word) => word.id);
    const { body } = await request(app).get(`/v1/user/vocabulary/states?ids=${ids.join(',')}`);
    return ids.map((id) => [body.states[id].card, body.states[id].paused]);
  };

  it('a paused word says so, and saving it again brings it back', async () => {
    const save = () => call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word' });
    await save();
    expect(await cardStates(TABERU, NOMU)).toEqual([
      [keyOf(TABERU), undefined],
      [undefined, undefined],
    ]);

    await call('post', '/cards/actions', { action: 'suspend', keys: [keyOf(TABERU)] });
    expect(await cardStates(TABERU)).toEqual([[keyOf(TABERU), true]]);

    // It says which ones were paused, so that taking it back leaves them as they were.
    expect((await save()).body).toEqual({
      cards: [{ wordId: TABERU.id, key: keyOf(TABERU), added: true }],
      paused: [keyOf(TABERU)],
      deck: { id: expect.any(Number), name: 'My words' },
      marks: [],
    });
    expect(await cardStates(TABERU)).toEqual([[keyOf(TABERU), undefined]]);
    expect((await save()).body.paused).toEqual([]);

    await call('post', '/cards/actions', { action: 'suspend', keys: [keyOf(TABERU)] });
    await call('post', '/cards/actions', { action: 'remove', keys: [keyOf(TABERU)] });
    expect((await save()).body).toMatchObject({ cards: [{ added: true }], paused: [] });
  });

  it('studying a word takes back that they knew it or did not want it, and says so for undo', async () => {
    const mark = (word: { id: number }, state: string) =>
      request(app).put(`/v1/user/vocabulary/marks/${word.id}`).send({ state });
    const states = async () => {
      const { body } = await request(app).get(`/v1/user/vocabulary/states?ids=${TABERU.id},${NOMU.id},${KAO.id}`);
      return [TABERU, NOMU, KAO].map(({ id }) => [body.states[id].state, body.states[id].dueIn]);
    };
    await mark(TABERU, 'known');
    await mark(NOMU, 'ignored');
    expect(await states()).toEqual([
      ['mastered', undefined],
      ['ignored', undefined],
      ['unknown', undefined],
    ]);

    const words = [TABERU, NOMU, KAO].map(({ id }) => ({ wordId: id }));
    const added = await call('post', '/cards', { words, from: 'word' });

    expect(added.body.marks).toEqual([
      { wordId: NOMU.id, state: 'ignored' },
      { wordId: TABERU.id, state: 'known' },
    ]);
    // The site knows at once, without waiting for the next review.
    expect(await states()).toEqual([
      ['new', undefined],
      ['new', undefined],
      ['new', undefined],
    ]);
    await call('post', '/reviews', { reviews: [failed(KAO, Date.now())] });
    await call('post', '/cards/actions', { action: 'remove', keys: [keyOf(TABERU)] });
    expect(await states()).toEqual([
      ['unknown', undefined],
      ['new', undefined],
      ['learning', 0],
    ]);
  });

  it('a word studied under two readings is not paused while one of them comes up', async () => {
    const NIPPON = { id: 1582710, kanji: ['日本'], kana: ['にほん', 'にっぽん'] };
    await seedWords([NIPPON]);
    for (const reading of NIPPON.kana) {
      await call('post', '/cards', { words: [{ wordId: NIPPON.id, reading }], from: 'word' });
    }

    await call('post', '/cards/actions', { action: 'suspend', keys: [`${NIPPON.id}:にっぽん:reading`] });

    expect(await cardStates(NIPPON)).toEqual([[`${NIPPON.id}:にほん:reading`, undefined]]);
  });

  it.each([
    ['resetting the vocabulary', '/v1/user/vocabulary'],
    ['taking every mark back', '/v1/user/vocabulary/sources/manual'],
  ])('%s brings back the words that were marked, not the ones paused by hand', async (_, path) => {
    await call('post', '/cards', { words: [TABERU, NOMU, KAO].map(({ id }) => ({ wordId: id })), from: 'word' });
    await call('post', '/cards/actions', { action: 'known', keys: [keyOf(TABERU)] });
    await request(app).put(`/v1/user/vocabulary/marks/${NOMU.id}`).send({ state: 'ignored' });
    await call('post', '/cards/actions', { action: 'suspend', keys: [keyOf(KAO)] });
    expect((await cardStates(TABERU, NOMU, KAO)).map(([, paused]) => paused)).toEqual([true, true, true]);

    expect((await request(app).delete(path)).status).toBe(200);

    expect((await cardStates(TABERU, NOMU, KAO)).map(([, paused]) => paused)).toEqual([undefined, undefined, true]);
  });

  it('a word marked as known or ignored anywhere on the site stops coming up, until the mark is taken back', async () => {
    await call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word' });
    const paused = async () => {
      const [row] = await TestDataSource.query(
        `SELECT suspended_at IS NOT NULL AS paused FROM "StudyCard" WHERE user_id = $1`,
        [reader.id],
      );
      return row.paused;
    };
    const mark = (state: string | null) => request(app).put(`/v1/user/vocabulary/marks/${TABERU.id}`).send({ state });

    await mark('known');
    expect(await paused()).toBe(true);
    await mark(null);
    expect(await paused()).toBe(false);
    await request(app)
      .put('/v1/user/vocabulary/marks/bulk')
      .send({ wordIds: [TABERU.id], state: 'ignored' });
    expect(await paused()).toBe(true);
  });

  it('suspends and brings back', async () => {
    await call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word' });

    const done = await call('post', '/cards/actions', { action: 'suspend', keys: [keyOf(TABERU)] });

    expect(done.body).toEqual({ cards: 1, undo: [], paused: [], known: [], ignored: [] });
    const rows = await TestDataSource.query(`SELECT suspended_at FROM "StudyCard" WHERE user_id = $1`, [reader.id]);
    expect(rows).toEqual([{ suspended_at: expect.any(Date) }]);
  });

  it('refuses an action that does not exist', async () => {
    expect((await call('post', '/cards/actions', { action: 'burn', keys: [keyOf(TABERU)] })).status).toBe(400);
  });

  it('takes the invisible characters out of pasted text, and keeps its lines', async () => {
    await call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word' });

    const edit = { key: keyOf(TABERU), note: ' one\u0000\r\n\ttwo\u001f ', meaning: '\u0000' };
    expect((await call('patch', '/cards', edit)).status).toBe(204);

    const [card] = await TestDataSource.query(`SELECT note, meaning FROM "StudyCard" WHERE user_id = $1`, [reader.id]);
    expect(card).toEqual({ note: 'one\n\ttwo', meaning: null });

    // Half of a letter, as a text cut in the middle of one leaves it.
    const cut = { key: keyOf(TABERU), note: 'eat \ud83c', meaning: '𠮟る 🍣' };
    expect((await call('patch', '/cards', cut)).status).toBe(204);
    const [after] = await TestDataSource.query(`SELECT note, meaning FROM "StudyCard" WHERE user_id = $1`, [reader.id]);
    expect(after).toEqual({ note: 'eat', meaning: '𠮟る 🍣' });
  });

  it('keeps a scene, a meaning and a note', async () => {
    const { segments } = await seedTitle(['食べる']);
    const edit = { key: keyOf(TABERU), segment: segments[0]?.publicId, pinned: true, meaning: ' comer ', note: '' };

    expect((await call('patch', '/cards', edit)).status).toBe(204);

    const [row] = await TestDataSource.query(
      `SELECT segment_id, pinned, meaning, note FROM "StudyCard" WHERE user_id = $1`,
      [reader.id],
    );
    expect(row).toEqual({ segment_id: segments[0]?.id, pinned: true, meaning: 'comer', note: null });
    expect((await call('patch', '/cards', { ...edit, segment: 'noexiste' })).status).toBe(404);
  });
});

describe('a request that makes no sense', () => {
  const HUGE = 99_999_999_999;
  const NUL_KEY = `${TABERU.id}:た\u0000べる:reading`;

  it.each([
    ['delete', `/sources/${HUGE}`, undefined],
    ['patch', `/sources/${HUGE}`, { active: false }],
    ['patch', '/sources/1', { active: 'yes' }],
    ['patch', '/sources/1', { options: { order: 'loud' } }],
    ['patch', '/sources/1', { options: { what: 'times', amount: -3 } }],
    ['patch', '/sources/1', { options: { without: ['noun', 'planet'] } }],
    ['patch', '/sources/1', { options: 'random' }],
    ['delete', `/decks/${HUGE}`, undefined],
    ['patch', '/decks/x', { name: 'Mine' }],
    ['post', '/decks', {}],
    ['post', '/decks', { name: ' \u0000 ' }],
    ['post', '/decks', { name: 'Mine', settings: { retention: 2 } }],
    ['post', '/decks', { name: 'Mine', settings: { sound: 'loud' } }],
    ['post', '/decks', { name: 'Mine', sources: { kind: 'word_set', list: 'jlpt-n5' } }],
    ['post', '/decks', { name: 'Mine', sources: [{ kind: 'planet' }] }],
    ['post', '/decks', { name: 'Mine', sources: Array(101).fill({ kind: 'word_set', list: 'jlpt-n5' }) }],
    ['patch', '/decks/1', { name: '' }],
    ['patch', '/decks/1', { settings: { newPerDay: -1 } }],
    ['delete', '/decks/1', { moveTo: 'x' }],
    ['post', '/decks/1/sources', { sources: [] }],
    ['put', '/decks/1/sources', { ids: [HUGE] }],
    ['put', '/decks/1/sources', { ids: 'all' }],
    ['put', '/decks', { ids: [HUGE] }],
    ['put', '/decks', { ids: 'all' }],
    ['post', '/history/restore', {}],
    ['post', '/history/restore', { at: 9e15 }],
    ['post', '/more', {}],
    ['post', '/more', { count: 7 }],
    ['post', '/more', { count: '10' }],
    ['post', '/session', { deck: 'x' }],
    ['post', '/cards/actions', { action: 'suspend', keys: [NUL_KEY] }],
    ['post', '/reviews', { reviews: [{ ...knew(TABERU, Date.now()), key: NUL_KEY }] }],
    ['post', '/session', { have: [NUL_KEY] }],
    ['post', '/session', { apart: [NUL_KEY] }],
    ['post', '/session', { reserve: 'all' }],
    ['patch', '/cards', { key: NUL_KEY, note: 'x' }],
  ] as const)('is refused, not an error of ours: %s %s', async (method, path, body) => {
    expect((await call(method, path, body)).status).toBe(400);
  });
});

describe('decks', () => {
  /** What the page shows of the decks and what is in them. */
  const decks = async () => (await call('get')).body.summary.decks;
  const N5 = { kind: 'word_set', list: 'jlpt-n5' };
  const seedLists = () =>
    TestDataSource.query(
      `INSERT INTO "WordSet" (slug, name, rule_json, word_ids, word_count)
       VALUES ('jlpt-n5', 'N5', '{}', $1::int[], 2), ('jlpt-n4', 'N4', '{}', $2::int[], 2)
       ON CONFLICT (slug) DO UPDATE SET word_ids = EXCLUDED.word_ids, word_count = 2`,
      [
        [TABERU.id, NOMU.id],
        [NOMU.id, KAO.id],
      ],
    );

  /** A deck with these words, saved in it one by one. */
  const make = async (name: string, ...words: Array<{ id: number }>): Promise<number> => {
    const { id } = (await call('post', '/decks', { name })).body;
    for (const { id: wordId } of words) await call('post', '/cards', { words: [{ wordId }], from: 'word', deck: id });
    return id;
  };

  it('are made with what gives them words, change of name and settings, and go away and come back', async () => {
    await seedLists();
    const { id } = (await call('post', '/decks', { name: ' Beginner ', sources: [N5], settings: { newPerDay: 1 } }))
      .body;
    expect(await decks()).toMatchObject([
      {
        id,
        name: 'Beginner',
        today: { fresh: 1, learning: 0, due: 0 },
        settings: { newPerDay: 1 },
        sources: [{ kind: 'word_set', active: true, list: 'jlpt-n5', words: { total: 2, left: 2 } }],
      },
    ]);

    expect((await call('patch', `/decks/${id}`, { name: 'N5', settings: { retention: 0.85 } })).status).toBe(204);
    expect(await decks()).toMatchObject([{ name: 'N5', settings: { newPerDay: 1, retention: 0.85 } }]);
    // Null is as the rest of the site does.
    expect((await call('patch', `/decks/${id}`, { settings: { newPerDay: null } })).status).toBe(204);
    expect((await decks())[0]).toMatchObject({ name: 'N5', settings: { retention: 0.85 }, today: { fresh: 2 } });

    expect((await call('delete', `/decks/${id}`)).body).toEqual({ anki: null });
    expect(await decks()).toEqual([]);
    expect((await call('patch', `/decks/${id}`, { name: 'x' })).status).toBe(404);
    expect((await call('post', `/decks/${id}/restore`)).status).toBe(204);
    expect(await decks()).toMatchObject([{ id, name: 'N5', sources: [{ list: 'jlpt-n5' }] }]);
  });

  it('go in the order that the reader puts them', async () => {
    const [one, two, three] = [await make('One'), await make('Two'), await make('Three')];
    const ids = async () => (await decks()).map((deck: { id: number }) => deck.id);
    expect(await ids()).toEqual([three, two, one]);
    expect((await call('put', '/decks', { ids: [one, three, two] })).status).toBe(204);
    expect(await ids()).toEqual([one, three, two]);
  });

  it('give their words to another one when they go away', async () => {
    const from = await make('One', TABERU);
    const to = await make('Two');

    expect((await call('delete', `/decks/${from}`, { moveTo: from })).status).toBe(400);
    expect((await call('delete', `/decks/${from}`, { moveTo: to + 999 })).status).toBe(404);
    expect((await call('delete', `/decks/${from}`, { moveTo: to })).status).toBe(200);
    expect(await decks()).toMatchObject([{ id: to, cards: 1 }]);
  });

  it('leave their history when they go, unless it goes too, and all of it can be cleared', async () => {
    const since = async () => (await call('get')).body.summary.since;
    const [one, two] = [await make('One', TABERU), await make('Two', NOMU)];
    await call('post', '/reviews', { reviews: [knew(TABERU, Date.now())] });
    await call('delete', `/decks/${one}`, { forget: true });
    expect(await since()).toBeNull();

    await call('post', '/reviews', { reviews: [knew(NOMU, Date.now())] });
    await call('delete', `/decks/${two}`);
    expect(await since()).not.toBeNull();
    const { status, body } = await call('delete', '/history');
    expect([status, body]).toEqual([200, { at: expect.any(Number) }]);
    expect(await since()).toBeNull();
    expect((await call('get')).body.summary.today.answers).toBe(0);
    expect((await call('post', '/history/restore', body)).status).toBe(204);
    expect(await since()).not.toBeNull();
  });

  it('take more sources, which change of place, stop, choose their words, and go away and come back', async () => {
    await seedLists();
    const { id } = (await call('post', '/decks', { name: 'Beginner', sources: [N5] })).body;
    const added = await call('post', `/decks/${id}/sources`, {
      sources: [{ kind: 'word_set', list: 'jlpt-n4', options: { without: ['verb'] } }],
    });
    expect(added).toMatchObject({ status: 201, body: { ids: [expect.any(Number)] } });
    const [n4] = added.body.ids;
    const sources = async () => (await decks())[0].sources;
    const [{ id: n5 }] = await sources();
    expect(await sources()).toMatchObject([
      { id: n5, options: { without: [] }, words: { all: 2, total: 2 } },
      { id: n4, options: { without: ['verb'] }, words: { all: 2, total: 1 } },
    ]);

    expect((await call('put', `/decks/${id}/sources`, { ids: [n4, n5] })).status).toBe(204);
    expect((await sources()).map((source: { id: number }) => source.id)).toEqual([n4, n5]);

    // What a change does not name stays as it is.
    expect((await call('patch', `/sources/${n4}`, { active: false })).status).toBe(204);
    expect((await sources())[0]).toMatchObject({ active: false, options: { without: ['verb'] } });
    expect((await call('patch', `/sources/${n4}`, { options: { what: 'common', amount: 500 } })).status).toBe(204);
    expect((await sources())[0]).toMatchObject({
      active: false,
      options: { what: 'common', amount: 500, without: [] },
    });

    expect((await call('delete', `/sources/${n5}`)).status).toBe(204);
    expect((await sources()).map((source: { id: number }) => source.id)).toEqual([n4]);
    expect((await call('post', `/sources/${n5}/restore`)).status).toBe(204);
    expect((await sources()).map((source: { id: number }) => source.id)).toEqual([n4, n5]);
    expect((await call('patch', '/sources/999999', { active: true })).status).toBe(404);
  });

  it('say what they would teach before they are made, and count a word of two of them once', async () => {
    await seedLists();
    await request(app).put(`/v1/user/vocabulary/marks/${TABERU.id}`).send({ state: 'known' });
    const { status, body } = await call('post', '/sources/count', {
      sources: [N5, { kind: 'word_set', list: 'jlpt-n4', options: { without: ['noun'] } }],
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      total: 2,
      left: 1,
      sources: [
        { all: 2, total: 2, left: 1, known: 1, kinds: { verb: 2 } },
        { all: 2, total: 1, left: 1, known: 0, kinds: { verb: 1, noun: 1 } },
      ],
    });
  });

  it('are asked one at a time when the reader opens one', async () => {
    const [one, two] = [await make('One', TABERU), await make('Two', NOMU)];
    const keys = async (deck?: number) =>
      (await call('post', '/session', { deck, timeZone: 'UTC' })).body.cards.map((card: { key: string }) => card.key);
    expect(await keys(one)).toEqual([keyOf(TABERU)]);
    expect(await keys(two)).toEqual([keyOf(NOMU)]);
    expect((await keys()).toSorted()).toEqual([keyOf(TABERU), keyOf(NOMU)].toSorted());
    expect((await call('post', '/session', { deck: two + 999 })).status).toBe(404);
  });

  it('change of cards, and it can be taken back', async () => {
    const from = await make('One', TABERU);
    const to = await make('Two');
    const change = (deck: number) => call('post', '/cards/deck', { keys: [keyOf(TABERU)], deck });

    expect((await change(to)).body).toEqual({ cards: 1, before: [{ deck: from, keys: [keyOf(TABERU)] }] });
    expect((await change(to)).body).toEqual({ cards: 0, before: [] });
    expect((await decks()).map((deck: { id: number; cards: number }) => [deck.id, deck.cards])).toEqual([
      [to, 1],
      [from, 0],
    ]);
    expect((await change(from)).body).toMatchObject({ cards: 1 });
  });

  it('do not take a title, an episode or a list that does not exist', async () => {
    const add = (source: object) =>
      call('post', '/decks', { name: 'x', sources: [source] }).then(({ status }) => status);
    expect(await add({ kind: 'media', media: 'noexiste' })).toBe(404);
    expect(await add({ kind: 'episode', media: 'noexiste' })).toBe(400);
    expect(await add({ kind: 'word_set', list: 'noexiste' })).toBe(400);
    const { media } = await seedTitle(['食べる']);
    expect(await add({ kind: 'episode', media: media.publicId, episode: 2 })).toBe(404);
    // Nothing is left half done.
    expect(await decks()).toEqual([]);
  });

  it('of another reader are not there', async () => {
    const { id } = (await call('post', '/decks', { name: 'Mine', sources: [] })).body;
    signedIn = (await TestDataSource.manager.getRepository('User').findOneByOrFail({ username: 'david' })) as User;
    for (const [method, path, body] of [
      ['patch', `/decks/${id}`, { name: 'x' }],
      ['delete', `/decks/${id}`, {}],
      ['post', `/decks/${id}/restore`, {}],
      ['post', `/decks/${id}/sources`, { sources: [N5] }],
      ['put', `/decks/${id}/sources`, { ids: [1] }],
    ] as const) {
      expect((await call(method, path, body)).status, `${method} ${path}`).toBe(404);
    }
  });
});

describe('another scene', () => {
  it('does not repeat the ones already shown', async () => {
    const { segments } = await seedTitle(['食べる', '食べた']);
    const scenes = segments.map((segment) => ({ segment: { publicId: segment.publicId } }));
    pickScenes.mockResolvedValue(new Map([[keyOf(TABERU), scenes]]));

    const res = await call('post', '/scenes', { key: keyOf(TABERU), exclude: [segments[0]?.publicId] });

    expect(res.body.scenes).toEqual([scenes[1]]);
    expect(pickScenes.mock.calls[0]?.[1]).toMatchObject([{ wordId: TABERU.id, recent: [segments[0]?.id] }]);
  });

  it('includes stroke references for inflected replacement scenes on writing cards', async () => {
    await TestDataSource.query(`INSERT INTO dict.kanji_strokes(character,paths,numbers) VALUES
      ('食', ARRAY['M1,1'], '[[1,1]]'),
      ('べ', ARRAY['M2,2'], '[[2,2]]'),
      ('た', ARRAY['M3,3'], '[[3,3]]')
      ON CONFLICT (character) DO UPDATE SET paths = EXCLUDED.paths, numbers = EXCLUDED.numbers`);
    const writing = keyOf(TABERU).replace(':reading', ':writing');
    const replacement = {
      segment: {
        publicId: 'seg-tabeta',
        textJa: { content: '食べた', tokens: [{ s: '食べた', d: '食べる', r: 'タベタ', b: 0, e: 3 }] },
      },
      wordTokens: [0],
    };
    pickScenes.mockResolvedValue(new Map([[writing, [replacement]]]));

    const res = await call('post', '/scenes', { key: writing, exclude: [] });

    expect(res.status).toBe(200);
    expect(res.body.scenes).toEqual([replacement]);
    expect(
      res.body.parts.map((part: { character: string; strokes: string[] }) => [part.character, part.strokes]),
    ).toEqual(
      expect.arrayContaining([
        ['食', ['M1,1']],
        ['べ', ['M2,2']],
        ['た', ['M3,3']],
      ]),
    );
  });
});

describe('words to listen to', () => {
  it('are the ones asked for, with their scenes', async () => {
    await call('post', '/reviews', { reviews: [knew(KAO, Date.now())] });
    pickScenes.mockResolvedValue(new Map([[keyOf(KAO), [{ segment: { publicId: 'scene' } }]]]));

    expect((await call('get', '/listen')).status).toBe(400);
    expect((await call('get', '/listen?words=yesterday')).status).toBe(400);
    expect((await call('get', '/listen?words=today&locale=es')).body).toMatchObject({
      words: [{ key: keyOf(KAO), headword: '顔', scenes: [{ segment: { publicId: 'scene' } }] }],
      total: 1,
      isToday: true,
    });
  });
});

describe('a sample card', () => {
  it('comes complete, in the language the reader uses', async () => {
    pickScenes.mockImplementation(
      async (_db: unknown, requests: Array<{ key: string }>) =>
        new Map(requests.map(({ key }) => [key, [{ segment: { publicId: 'scene' } }]])),
    );
    const { status, body } = await call('get', '/sample?locale=es');
    expect(status).toBe(200);
    expect(body.card).toMatchObject({
      key: keyOf(TABERU),
      schedule: { state: 'new' },
      word: { headword: '食べる' },
      scene: { segment: { publicId: 'scene' } },
    });
  });
});

describe('taking everything away', () => {
  it('gives every card with its history, a page at a time', async () => {
    const at = Date.now() - 86_400_000;
    await call('post', '/reviews', { reviews: [knew(TABERU, at), knew(NOMU, at)] });
    await call('post', '/cards/actions', { action: 'remove', keys: [keyOf(NOMU)] });

    const { body } = await call('get', '/export');

    expect(body).toMatchObject({ next: null, settings: { newPerDay: 10 }, decks: [] });
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({
      key: keyOf(TABERU),
      word: '食べる',
      addedFrom: 'list',
      suspended: false,
      reviews: [{ at, rating: 3, ms: 4000, state: 0, origin: 'web' }],
    });
    expect(body.cards[0]).not.toHaveProperty('content');
  });

  it('starts with how many cards there are, paused ones too, and the rules their dates came from', async () => {
    await call('patch', '/settings', { retention: 0.85 });
    await call('post', '/reviews', { reviews: [knew(TABERU, Date.now()), knew(NOMU, Date.now())] });
    await call('post', '/cards/actions', { action: 'suspend', keys: [keyOf(NOMU)] });

    const { body } = await call('get', '/export');

    expect(body).toMatchObject({ total: 2, rules: { retention: 0.85, dayStartHour: 4 } });
    expect(body.rules.weights).toHaveLength(34);
    expect(body.cards.map((card: { suspended: boolean }) => card.suspended)).toEqual([false, true]);
  });

  it('adds what the card shows for a file that needs it', async () => {
    await call('post', '/reviews', { reviews: [knew(TABERU, Date.now())] });

    const { body } = await call('get', '/export?content=1&locale=en');

    expect(body.cards[0].content).toMatchObject({ word: { headword: '食べる' }, scene: null, ambiguous: false });
  });

  it('says the decks, and names what gives them words as the site does', async () => {
    const { media } = await seedTitle();
    const episode = { kind: 'episode', media: media.publicId, episode: 1, options: { what: 'times', amount: 4 } };
    const sources = [episode, { kind: 'word_set', list: 'jlpt-n4' }];
    await call('post', '/decks', { name: 'Anime', settings: { newPerDay: 3 }, sources });
    // Only a deck of before has so many of the most common words.
    await TestDataSource.query(`UPDATE "StudySource" SET first = 2000 WHERE kind = 'word_set'`);
    await call('post', '/cards', { words: [{ wordId: TABERU.id }], from: 'word', name: 'Mine' });

    const { body } = await call('get', '/export');

    const none = { list: null, media: null, episode: null, collection: null, text: null };
    expect(body.decks).toEqual([
      expect.objectContaining({ name: 'Mine', settings: {}, anki: null, sources: [] }),
      {
        name: 'Anime',
        createdAt: expect.any(Number),
        settings: { newPerDay: 3 },
        anki: null,
        sources: [
          { ...none, ...episode, active: true },
          { ...none, kind: 'word_set', list: 'common-2000', active: true, options: {} },
        ],
      },
    ]);
    expect(body.cards).toMatchObject([{ key: keyOf(TABERU), deck: 'Mine' }]);
  });

  it('leaves for the next page the words whose histories would make this one too long', async () => {
    await call('post', '/reviews', { reviews: [TABERU, NOMU, KAO].map((word) => knew(word, Date.now())) });
    await TestDataSource.query(
      `INSERT INTO "StudyReview" (user_id, client_id, card_id, reviewed_at, rating, state_before)
       SELECT c.user_id, gen_random_uuid(), c.id, now() - n * interval '1 minute', 3, 2
         FROM "StudyCard" c CROSS JOIN generate_series(1, 8000) n`,
    );

    const first = await call('get', '/export');
    const second = await call('get', `/export?after=${first.body.next}`);

    const keys = (page: { body: { cards: Array<{ key: string }> } }) => page.body.cards.map((card) => card.key);
    expect([keys(first), keys(second)]).toEqual([[keyOf(TABERU), keyOf(NOMU)], [keyOf(KAO)]]);
    expect(first.body.cards[1].reviews).toHaveLength(8001);
    expect(second.body.next).toBeNull();
  });

  it("never includes another reader's cards", async () => {
    await call('post', '/reviews', { reviews: [knew(TABERU, Date.now())] });
    signedIn = (await TestDataSource.manager.getRepository('User').findOneByOrFail({ username: 'david' })) as User;

    expect((await call('get', '/export')).body.cards).toEqual([]);
  });
});

it('emptying My Vocabulary leaves the words of the study cards, and nothing else', async () => {
  await call('post', '/reviews', { reviews: [knew(TABERU, Date.now())] });
  await call('post', '/finish', {});
  await TestDataSource.query(
    `INSERT INTO "UserVocabularySource" (user_id, source, word_ids, states) VALUES ($1, 'jpdb', $2, '{1}')`,
    [reader.id, [NOMU.id]],
  );

  const res = await request(app).delete('/v1/user/vocabulary');

  expect(res.body.counts).toEqual({
    known: 0,
    mature: 0,
    mastered: 0,
    young: 1,
    learning: 0,
    new: 0,
    suspended: 0,
    ignored: 0,
  });
  const left = await TestDataSource.query(`SELECT source, word_ids FROM "UserVocabularySource" WHERE user_id = $1`, [
    reader.id,
  ]);
  expect(left).toEqual([{ source: 'nadeshiko', word_ids: [TABERU.id] }]);
});

describe('a profile that the version before wrote during a deploy, when the migrations were already applied', () => {
  /** Its own statement, which knows nothing of the newer counts. Returns the revision it leaves. */
  const writtenBefore = async (known: number[], learning: number): Promise<number> => {
    const [{ revision }] = await TestDataSource.query(
      `WITH u AS (
         UPDATE "User" SET vocabulary_revision = vocabulary_revision + 1 WHERE id = $1 RETURNING vocabulary_revision
       )
       SELECT vocabulary_revision AS revision FROM u`,
      [reader.id],
    );
    await TestDataSource.query(
      `INSERT INTO "UserVocabulary" (user_id, known_ids, ignored_ids, covered_ids, known_count, learning_count,
                                     ignored_count, revision, new_count, updated_at)
       VALUES ($1, $2::int[], '{}', '{}', $3, $4, 0, $5, 0, now())
       ON CONFLICT (user_id) DO UPDATE SET
         known_ids = EXCLUDED.known_ids,
         ignored_ids = EXCLUDED.ignored_ids,
         covered_ids = EXCLUDED.covered_ids,
         known_count = EXCLUDED.known_count,
         learning_count = EXCLUDED.learning_count,
         ignored_count = EXCLUDED.ignored_count,
         new_count = EXCLUDED.new_count,
         revision = EXCLUDED.revision,
         updated_at = now()`,
      [reader.id, known, known.length, learning, revision],
    );
    vocabularyProfileCache.clear();
    return revision;
  };
  const overview = async () => (await request(app).get('/v1/user/vocabulary')).body;

  it('is counted again when they have mature words, and only once', async () => {
    await TestDataSource.query(
      `INSERT INTO "UserVocabularySource" (user_id, source, word_ids, states) VALUES ($1, 'jpdb', $2, $3)`,
      [reader.id, [NOMU.id], [VOCAB_STATE.KNOWN]],
    );
    const revision = await writtenBefore([NOMU.id], 0);

    const first = await overview();
    expect(first.counts).toMatchObject({ known: 1, mature: 1, mastered: 0, young: 0, learning: 0 });
    expect(first.revision).toBe(revision + 1);
    expect((await overview()).revision).toBe(revision + 1);
  });

  it('is counted again when they have only young words, and only once', async () => {
    await call('post', '/reviews', { reviews: [knew(TABERU, Date.now())] });
    await call('post', '/finish', {});
    // For that version a young word was one being learned.
    await TestDataSource.query(
      `UPDATE "UserVocabularySource" SET states = $2 WHERE user_id = $1 AND source = 'nadeshiko'`,
      [reader.id, [VOCAB_STATE.LEARNING]],
    );
    await TestDataSource.query(`DELETE FROM "UserVocabulary" WHERE user_id = $1`, [reader.id]);
    const revision = await writtenBefore([], 1);

    const first = await overview();
    expect(first.counts).toMatchObject({ known: 0, mature: 0, mastered: 0, young: 1, learning: 0 });
    expect(first.revision).toBe(revision + 1);
    expect((await overview()).revision).toBe(revision + 1);
  });

  it('is merged again for the searches too, and only once', async () => {
    await TestDataSource.query(
      `INSERT INTO "UserVocabularySource" (user_id, source, word_ids, states) VALUES ($1, 'jpdb', $2, $3)`,
      [reader.id, [NOMU.id, KAO.id], [VOCAB_STATE.KNOWN, VOCAB_STATE.SUSPENDED]],
    );
    const revision = await writtenBefore([NOMU.id, KAO.id], 0);

    for (let read = 0; read < 2; read++) {
      const profile = await getCachedUserVocabulary(TestDataSource, reader.id, revision + read);
      expect(profile.knownIds).toEqual([NOMU.id]);
      expect(profile.revision).toBe(revision + 1);
      vocabularyProfileCache.clear();
    }
  });
});
