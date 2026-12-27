import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { type SeedWord, seedWords, YABAI } from '../../helpers/studyFixtures';

const { msearch, search, attribute, watched } = vi.hoisted(() => ({
  msearch: vi.fn(),
  search: vi.fn(),
  attribute: vi.fn(),
  watched: vi.fn(),
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { msearch, search },
}));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  attributeTokensOnDemand: attribute,
}));
vi.mock('@app/services/media/watchedMedia', () => ({ loadWatchedMediaContext: watched }));

import { Media } from '@app/models';
import { SegmentResponse } from '@app/services/search/segmentDocument/SegmentResponse';
import { pickScenes, readAsCard, sceneCost, type SceneReader, type SceneRequest } from '@app/services/study/scenes';

setupTestSuite();

const TABERU = 1358280;
const plain = { id: 1, characters: 15, quality: 0, mediaId: 7, unknown: 0, durationMs: 3000 };
const nothing = new Set<number>();

describe('how well a sentence suits the reader', () => {
  const cost = (scene: Partial<typeof plain>, titles = nothing, recent: number[] = []) =>
    sceneCost({ ...plain, ...scene }, titles, recent);

  it('weighs new words most: one at a time', () => {
    expect(cost({ unknown: 1 })).toBeLessThan(cost({ unknown: 2 }));
    // Better a worse sentence they follow than a perfect one with two more words to look up.
    expect(cost({ quality: 1, unknown: 0 })).toBeLessThan(cost({ quality: 0, unknown: 2 }));
  });

  it('prefers the titles they watch and sentences that are not too short or long', () => {
    expect(cost({}, new Set([7]))).toBeLessThan(cost({}));
    expect(cost({ characters: 3 })).toBeGreaterThan(cost({}));
    expect(cost({ characters: 60 })).toBeGreaterThan(cost({}));
  });

  it('puts those titles before any other for a reader who wants that, unless the scene was just seen', () => {
    const first = (scene: Partial<typeof plain>, recent: number[] = []) =>
      sceneCost({ ...plain, ...scene }, new Set([7]), recent, 0, 100);
    expect(first({ quality: 2, unknown: 6, characters: 40 })).toBeLessThan(first({ mediaId: 8 }));
    expect(first({ id: 5 }, [5])).toBeGreaterThan(first({ mediaId: 8, quality: 2, unknown: 6 }));
  });

  it('gets longer and faster as the word settles, but never at the price of an unknown word', () => {
    const easy = { characters: 11, durationMs: 2600 };
    const hard = { characters: 21, durationMs: 3200 };
    const at = (days: number, scene: Partial<typeof plain>) => sceneCost({ ...plain, ...scene }, nothing, [], days);
    expect(at(0, easy)).toBeLessThan(at(0, hard));
    expect(at(120, hard)).toBeLessThan(at(120, easy));
    expect(at(0, { characters: 38, durationMs: 3000 })).toBeLessThan(at(0, { ...easy, unknown: 1 }));
  });

  it('repeats a scene seen lately only when there is nothing else, the oldest first', () => {
    expect(cost({ id: 5 }, nothing, [5])).toBeGreaterThan(cost({ quality: 2, unknown: 6, characters: 90 }));
    expect(cost({ id: 5 }, nothing, [4, 5])).toBeLessThan(cost({ id: 4 }, nothing, [4, 5]));
  });
});

describe('picking scenes', () => {
  const reader = (known: number[] = [], familiar: number[] = []): SceneReader => ({
    user: { id: 1, preferences: {} } as SceneReader['user'],
    vocabulary: { knownSet: new Set(known), ignoredSet: new Set() } as unknown as SceneReader['vocabulary'],
    familiar: new Set(familiar),
  });
  const db = { query: vi.fn() };
  const sampled = (hits: Array<{ id: number; wordIds: number[]; characters?: number; text?: string }>) => ({
    status: 200,
    hits: {
      hits: hits.map((hit) => ({
        _id: String(hit.id),
        _source: { textJa: hit.text ?? 'パンを食べた' },
        fields: { wordIds: hit.wordIds, characterCount: [hit.characters ?? 15], quality: [0], mediaId: [7] },
      })),
    },
  });
  const request = (more: Partial<SceneRequest> = {}): SceneRequest => ({
    key: 'k',
    wordId: TABERU,
    seed: 1,
    ...more,
  });
  /** The sentences the second search can read, with the word each one's only token is. */
  const token = (s: string) => ({ s, d: s, r: '', p: '動詞', pt: 'verb', kind: 'word' });
  const readable = (sentences: Record<number, number>, texts = ['食']) => {
    vi.spyOn(Media, 'getMediaInfoMap').mockResolvedValue({ results: new Map() } as never);
    search.mockResolvedValue({ hits: { hits: Object.keys(sentences).map((id) => ({ _id: id, _source: {} })) } });
    vi.spyOn(SegmentResponse, 'buildSearchResultSegments').mockReturnValue({
      segments: Object.keys(sentences).map((id) => ({
        id: Number(id),
        publicId: `s${id}`,
        mediaPublicId: 'm',
        textJa: { tokens: texts.map((text) => token(`${text}${id}`)) },
      })),
      mediaMap: { m: { publicId: 'm' } },
    } as never);
    attribute.mockImplementation(async (tokens: Array<{ s: string }>) => {
      const { tokenAttributionCacheKey } = await import('@app/services/search/segmentDocument/wordAttribution');
      return new Map(
        tokens.map((token) => [
          tokenAttributionCacheKey(token as never),
          sentences[Number(token.s.replace(/\D/g, ''))],
        ]),
      );
    });
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    msearch.mockReset();
    search.mockReset();
    watched.mockReset().mockResolvedValue({ watchedMediaIds: new Set(), spoilerMustNot: [] });
    db.query.mockReset().mockResolvedValue([{ word_id: TABERU, forms: ['食べる', 'たべる'] }]);
  });

  it('shows the sentence with the fewest new words, counting what they learn here as known', async () => {
    msearch.mockResolvedValue({
      responses: [
        sampled([
          { id: 1, wordIds: [TABERU, 10, 11] },
          { id: 2, wordIds: [TABERU, 12, 13] },
        ]),
      ],
    });
    readable({ 1: TABERU, 2: TABERU });

    const scenes = await pickScenes(db, [request()], reader([12], [13]));

    expect(scenes.get('k')).toMatchObject([{ segment: { publicId: 's2' }, unknown: 0, wordTokens: [0] }]);
  });

  it('never shows a sentence that says another word with the same letters', async () => {
    msearch.mockResolvedValue({
      responses: [
        sampled([
          { id: 1, wordIds: [TABERU] },
          { id: 2, wordIds: [TABERU, 10] },
        ]),
      ],
    });
    readable({ 1: 999, 2: TABERU });

    const scenes = await pickScenes(db, [request()], reader());

    expect(scenes.get('k')?.map((scene) => scene.segment.publicId)).toEqual(['s2']);
  });

  it('for the ear is a clear one with nothing else unknown, and not the one the word was read in', async () => {
    const answers = () =>
      msearch.mockResolvedValue({
        responses: [
          sampled([
            { id: 1, wordIds: [TABERU] },
            { id: 2, wordIds: [TABERU, 10] },
            { id: 3, wordIds: [TABERU], characters: 30 },
          ]),
        ],
      });
    answers();
    readable({ 1: TABERU, 2: TABERU, 3: TABERU });
    const pick = async (more: Partial<SceneRequest>, known: number[] = []) =>
      (await pickScenes(db, [request(more)], reader(known))).get('k')?.map((scene) => scene.segment.publicId);

    expect(await pick({ byEar: 'only', lastRead: 1 })).toEqual(['s3']);
    msearch.mockResolvedValue({ responses: [sampled([{ id: 2, wordIds: [TABERU, 10] }])] });
    expect(await pick({ byEar: 'only' })).toBeUndefined();
    expect(await pick({ byEar: 'rather' })).toEqual(['s2']);
    // The one it was read in comes back only when there is no other.
    msearch.mockResolvedValue({
      responses: [
        sampled([
          { id: 1, wordIds: [TABERU] },
          { id: 2, wordIds: [TABERU, 10] },
        ]),
      ],
    });
    expect(await pick({ byEar: 'rather', lastRead: 1 })).toEqual(['s2']);
    msearch.mockResolvedValue({ responses: [sampled([{ id: 1, wordIds: [TABERU] }])] });
    expect(await pick({ byEar: 'rather', lastRead: 1 })).toEqual(['s1']);
  });

  it('comes from one episode, whatever the spoiler guard says, once it has been watched', async () => {
    const guard = { bool: { must: [{ term: { mediaId: 7 } }] } };
    watched.mockResolvedValue({ watchedMediaIds: new Set(), spoilerMustNot: [guard] });
    msearch.mockResolvedValue({ responses: [sampled([{ id: 1, wordIds: [TABERU] }])] });
    readable({ 1: TABERU });
    const searched = () => JSON.stringify(msearch.mock.lastCall);

    await pickScenes(db, [request()], reader());
    expect(searched()).toContain(JSON.stringify(guard));
    await pickScenes(db, [request()], reader(), { mediaId: 7, episode: 3 });
    expect(searched()).not.toContain(JSON.stringify(guard));
    expect(searched()).toContain('{"term":{"episode":3}}');
  });

  it('gives several to choose from when asked', async () => {
    msearch.mockResolvedValue({
      responses: [sampled([1, 2, 3, 4].map((id) => ({ id, wordIds: [TABERU], characters: 10 + id })))],
    });
    readable({ 1: TABERU, 2: TABERU, 3: TABERU, 4: TABERU });

    expect((await pickScenes(db, [request({ count: 3 })], reader())).get('k')).toHaveLength(3);
  });

  it('does not search for a scene that is already decided', async () => {
    readable({ 44: 999 });

    const scenes = await pickScenes(db, [request({ segmentId: 44 })], reader());

    expect(msearch).not.toHaveBeenCalled();
    // Shown even though the word can't be marked in it: the reader chose it.
    expect(scenes.get('k')).toMatchObject([{ segment: { publicId: 's44' }, wordTokens: [] }]);
  });

  it('leaves the word without scene when the search fails, instead of failing the session', async () => {
    msearch.mockResolvedValue({ responses: [{ status: 500, error: { type: 'x', reason: 'y' } }] });

    expect(await pickScenes(db, [request()], reader())).toEqual(new Map());
  });

  it('keeps out what the reader hides and what would spoil a show they are watching', async () => {
    const spoiler = { term: { episode: 9 } };
    watched.mockResolvedValue({ watchedMediaIds: new Set([7]), spoilerMustNot: [spoiler] });
    msearch.mockResolvedValue({ responses: [sampled([])] });

    await pickScenes(db, [request()], reader());

    const search = msearch.mock.calls[0]?.[0].searches[1];
    expect(search?.query.function_score.query.bool.must_not).toContainEqual(spoiler);
  });

  it('prefers a sentence that has the word as it is written, unless it is much harder to follow', async () => {
    readable({ 1: TABERU, 2: TABERU, 3: TABERU });
    const first = async (...hits: Parameters<typeof sampled>[0]) => {
      msearch.mockResolvedValue({ responses: [sampled(hits)] });
      return (await pickScenes(db, [request()], reader())).get('k')?.[0]?.segment.publicId;
    };
    db.query.mockResolvedValue([{ word_id: TABERU, forms: ['食べる'] }]);
    const inKana = { id: 1, wordIds: [TABERU], text: 'パンをたべた' };
    expect(await first(inKana, { id: 2, wordIds: [TABERU, 5] })).toBe('s2');
    expect(await first(inKana, { id: 3, wordIds: [TABERU, 5, 6, 7] })).toBe('s1');
    // It is also written in kana, so both are as good.
    db.query.mockResolvedValue([{ word_id: TABERU, forms: ['食べる', 'たべる'] }]);
    expect(await first(inKana, { id: 2, wordIds: [TABERU, 5] })).toBe('s1');
  });

  it('marks the word where it has its kanji, and in kana only when it has them nowhere', async () => {
    msearch.mockResolvedValue({ responses: [sampled([{ id: 1, wordIds: [TABERU] }])] });
    readable({ 1: TABERU }, ['たべ', '食べ']);
    expect((await pickScenes(db, [request()], reader())).get('k')?.[0]?.wordTokens).toEqual([1]);
    readable({ 1: TABERU }, ['たべ']);
    expect((await pickScenes(db, [request()], reader())).get('k')?.[0]?.wordTokens).toEqual([0]);
  });

  it('reads the word as its card does', async () => {
    msearch.mockResolvedValue({ responses: [sampled([{ id: 1, wordIds: [TABERU] }])] });
    readable({ 1: TABERU }, ['食']);
    const key = `${TABERU}:しょく:reading`;

    const [scene] = (await pickScenes(db, [request({ key })], reader())).get(key) ?? [];

    expect(scene?.segment.textJa.tokens).toMatchObject([{ s: '食1', r: 'ショク' }]);
  });
});

describe('the reading of a word in its sentence', () => {
  const nihon = { s: '日本', d: '日本', r: 'ニッポン', f: [{ t: '日本', r: 'にっぽん' }] };
  const agaru = { s: '上がる', d: '上がる', r: 'ノガル', f: [{ t: '上', r: 'の' }, { t: 'がる' }] };

  it('is the one of the card, over its kanji', () => {
    expect(readAsCard([nihon, nihon], [1], 'にほん')).toEqual([
      nihon,
      { ...nihon, r: 'ニホン', f: [{ t: '日本', r: 'にほん' }] },
    ]);
    expect(readAsCard([agaru], [0], 'あがる')).toEqual([
      { ...agaru, r: 'アガル', f: [{ t: '上', r: 'あ' }, { t: 'がる' }] },
    ]);
  });

  it('is left alone when the card does not say how that form is read', () => {
    const inflected = { s: '来た', d: '来る', r: 'キタ', f: [{ t: '来', r: 'き' }, { t: 'た' }] };
    const kana = { s: 'にっぽん', d: 'にっぽん', r: 'ニッポン' };

    expect(readAsCard([inflected], [0], 'くる')).toEqual([inflected]);
    expect(readAsCard([kana], [0], 'にほん')).toEqual([kana]);
    expect(readAsCard([agaru], [0], 'にほん')).toEqual([agaru]);
  });
});

describe('the forms a word is looked for in', () => {
  const SUMU: SeedWord = { id: 1333280, kanji: ['住む'], kana: ['すむ'], gloss: 'to live' };
  const reader = {
    user: { id: 1, preferences: {} },
    vocabulary: { knownSet: new Set(), ignoredSet: new Set() },
    familiar: new Set(),
  } as unknown as SceneReader;
  type Search = { query: { function_score: { query: { bool: { filter: Array<{ bool?: { should: object[] } }> } } } } };

  async function formsOf(word: SeedWord): Promise<unknown[]> {
    msearch.mockReset().mockResolvedValue({ responses: [{ status: 200, hits: { hits: [] } }] });
    await pickScenes(TestDataSource, [{ key: 'k', wordId: word.id, seed: 1 }], reader);
    const sent = msearch.mock.calls[0]?.[0].searches[1] as Search | undefined;
    const filter = sent?.query.function_score.query.bool.filter ?? [];
    const text = filter.flatMap((part) => part.bool?.should ?? []);
    return [...new Set(text.flatMap((part) => Object.values(Object.values(part)[0] as object)))];
  }

  beforeEach(async () => {
    watched.mockReset().mockResolvedValue({ watchedMediaIds: new Set(), spoilerMustNot: [] });
    await seedWords([SUMU, YABAI]);
  });

  it('are the ones with kanji for a word that has them', async () => {
    expect(await formsOf(SUMU)).toEqual(['住む']);
    expect(await formsOf(YABAI)).toEqual(YABAI.kana);
  });

  it('are all of them for one that is usually written in kana', async () => {
    await TestDataSource.query(`UPDATE dict.sense SET misc = '{uk}' WHERE word_id = $1`, [SUMU.id]);
    expect(await formsOf(SUMU)).toEqual(['住む', 'すむ']);
  });

  it('are all of them for one whose kanji nobody writes today', async () => {
    await TestDataSource.query(`UPDATE dict.form SET tags = '{rK}' WHERE word_id = $1 AND NOT kana`, [SUMU.id]);
    expect(await formsOf(SUMU)).toEqual(['住む', 'すむ']);
  });
});
