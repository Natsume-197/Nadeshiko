import { kanjiTarget } from '@brigadasos/nadeshiko-shared/study';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { type SeedWord, seedWords, YABAI } from '../../helpers/studyFixtures';

const { count, msearch, search, attribute, watched } = vi.hoisted(() => ({
  count: vi.fn(),
  msearch: vi.fn(),
  search: vi.fn(),
  attribute: vi.fn(),
  watched: vi.fn(),
}));
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { count, msearch, search },
}));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/search/segmentDocument/wordAttributionLookup')>()),
  attributeTokensOnDemand: attribute,
}));
vi.mock('@app/services/media/watchedMedia', () => ({ loadWatchedMediaContext: watched }));

import { Media } from '@app/models';
import { SegmentResponse } from '@app/services/search/segmentDocument/SegmentResponse';
import {
  countScenes,
  pickScenes,
  readAsCard,
  sceneCost,
  type SceneReader,
  type SceneRequest,
} from '@app/services/study/scenes';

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
    personalized: true,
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
  const readable = (
    sentences: Record<number, number>,
    texts = ['食'],
    writing?: Record<string, { s: string; r: string; d?: string; posLabel?: string }>,
  ) => {
    vi.spyOn(Media, 'getMediaInfoMap').mockResolvedValue({ results: new Map() } as never);
    search.mockResolvedValue({ hits: { hits: Object.keys(sentences).map((id) => ({ _id: id, _source: {} })) } });
    vi.spyOn(SegmentResponse, 'buildSearchResultSegments').mockReturnValue({
      segments: Object.keys(sentences).map((id) => ({
        id: Number(id),
        publicId: `s${id}`,
        mediaPublicId: 'm',
        textJa: writing?.[id]
          ? {
              content: writing[id].s,
              tokens: [{ ...token(writing[id].s), ...writing[id], b: 0, e: writing[id].s.length }],
            }
          : { content: texts.join(''), tokens: texts.map((text) => token(`${text}${id}`)) },
      })),
      mediaMap: { m: { publicId: 'm' } },
    } as never);
    attribute.mockImplementation(async (tokens: Array<{ s: string }>) => {
      const { tokenAttributionCacheKey } = await import('@app/services/search/segmentDocument/wordAttribution');
      return new Map(
        tokens.map((token) => [
          tokenAttributionCacheKey(token as never),
          writing ? TABERU : sentences[Number(token.s.replace(/\D/g, ''))],
        ]),
      );
    });
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    msearch.mockReset();
    search.mockReset();
    watched.mockReset().mockResolvedValue({ watchedMediaIds: new Set(), spoilerMustNot: [] });
    // The rest of what is asked is whether the word is a number or an interjection, and it is not.
    db.query
      .mockReset()
      .mockImplementation(async (sql: string) =>
        sql.includes('glosses') ? [] : [{ word_id: TABERU, forms: ['食べる', 'たべる'] }],
      );
  });

  it('can use a compound for writing, but refuses a scene without the character', async () => {
    const key = 'kanji:食:writing';
    const ask = request({ key, wordId: kanjiTarget('食', 'writing') });
    msearch.mockResolvedValue({ responses: [sampled([{ id: 1, wordIds: [999], text: '朝食を作る' }])] });
    readable({ 1: 999 }, ['朝食', 'を', '作る']);
    expect((await pickScenes(db, [ask], reader())).get(key)).toMatchObject([{ wordTokens: [0] }]);
    readable({ 1: 999 }, ['ごはん']);
    expect((await pickScenes(db, [ask], reader())).has(key)).toBe(false);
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

  it('uses personal vocabulary for ranking only with Smart Search access', async () => {
    msearch.mockResolvedValue({
      responses: [
        sampled([
          { id: 1, wordIds: [TABERU, 10] },
          { id: 2, wordIds: [TABERU, 12] },
        ]),
      ],
    });
    readable({ 1: TABERU, 2: TABERU });
    const first = async (known: number[], personalized: boolean) =>
      (await pickScenes(db, [request()], { ...reader(known), personalized })).get('k')?.[0]?.segment.publicId;
    expect(await first([10], false)).toBe('s1');
    expect(await first([12], false)).toBe('s1');
    expect(await first([12], true)).toBe('s2');
  });

  it('tries the next example instead of changing a name or mismatched pronunciation to the card reading', async () => {
    const key = `${TABERU}:つき:writing`;
    db.query.mockResolvedValue([{ word_id: TABERU, forms: ['月'] }]);
    msearch.mockResolvedValue({ responses: [sampled([1, 2, 3].map((id) => ({ id, wordIds: [TABERU] })))] });
    readable({ 1: TABERU, 2: TABERU, 3: TABERU }, [], {
      1: { s: '月', r: 'ガツ' },
      2: { s: '月', r: 'ツキ', posLabel: 'Proper noun' },
      3: { s: '月', r: 'ツキ' },
    });
    expect((await pickScenes(db, [request({ key })], reader())).get(key)?.[0]?.segment.publicId).toBe('s3');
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

  it('shows the line a title gave the word for when none writes it as the dictionary does', async () => {
    const line = sampled([{ id: 4, wordIds: [TABERU], text: 'タベル?' }]);
    const answer = () => {
      msearch.mockReset().mockResolvedValueOnce({ responses: [sampled([])] });
      msearch.mockResolvedValueOnce({ responses: [line] });
    };
    readable({ 4: TABERU });

    answer();
    const scenes = await pickScenes(db, [request()], { ...reader(), studied: new Set([7]) });
    expect(scenes.get('k')).toMatchObject([{ segment: { publicId: 's4' }, wordTokens: [0] }]);
    const { filter } = msearch.mock.calls[1]![0].searches[1].query.bool;
    expect(filter).toContainEqual({ terms: { mediaId: [7] } });
    expect(filter).toContainEqual({ terms: { wordIds: [TABERU] } });

    // Not for a word that no title gave, nor to write it or to begin with it by ear.
    const writing = { key: `${TABERU}:たべる:writing` };
    for (const [ask, studied] of [
      [request(), undefined],
      [request({ byEar: 'only' }), new Set([7])],
    ] as const) {
      answer();
      expect((await pickScenes(db, [ask], { ...reader(), studied })).size).toBe(0);
      expect(msearch).toHaveBeenCalledTimes(1);
    }
    msearch.mockReset().mockResolvedValue({ responses: [sampled([])] });
    await pickScenes(db, [request(writing)], { ...reader(), studied: new Set([7]) });
    // The search and the one by its exact spelling, and no more.
    expect(msearch).toHaveBeenCalledTimes(2);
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

  it('prefers a writing scene corroborated by the translation over a possible name', async () => {
    const key = `${TABERU}:たべる:writing`;
    const set = sampled([
      { id: 1, wordIds: [TABERU] },
      { id: 2, wordIds: [TABERU, 10] },
    ]);
    Object.assign(set.hits.hits[1]!, { matched_queries: ['writingMeaning'] });
    msearch.mockResolvedValue({ responses: [set] });
    readable({ 1: TABERU, 2: TABERU }, [], {
      1: { s: '食べる', r: 'タベル' },
      2: { s: '食べた', d: '食べる', r: 'タベタ' },
    });
    expect((await pickScenes(db, [request({ key })], reader())).get(key)?.[0]?.segment.publicId).toBe('s2');
  });
  it('prefers context to the isolated answer, even when that means writing a conjugation', async () => {
    const key = `${TABERU}:たべる:writing`;
    msearch.mockResolvedValue({
      responses: [
        sampled([
          { id: 1, wordIds: [TABERU], text: '食べる！' },
          { id: 2, wordIds: [TABERU], text: 'みんなでケーキを食べた。' },
        ]),
      ],
    });
    readable({ 1: TABERU, 2: TABERU }, [], {
      1: { s: '食べる', r: 'タベル' },
      2: { s: '食べた', d: '食べる', r: 'タベタ' },
    });
    expect((await pickScenes(db, [request({ key })], reader())).get(key)?.[0]?.segment.publicId).toBe('s2');
  });

  it('skips kana-only sentences when asking the reader to write a word', async () => {
    msearch.mockResolvedValue({ responses: [sampled([{ id: 1, wordIds: [TABERU] }])] });
    const key = `${TABERU}:たべる:writing`;
    readable({ 1: TABERU }, [], { 1: { s: 'たべる', r: 'タベル' } });
    expect((await pickScenes(db, [request({ key })], reader())).has(key)).toBe(false);
    readable({ 1: TABERU }, [], { 1: { s: '食べる', r: 'タベル' } });
    expect((await pickScenes(db, [request({ key })], reader())).get(key)).toMatchObject([{ wordTokens: [0] }]);
  });

  it('reads the word as its card does', async () => {
    msearch.mockResolvedValue({ responses: [sampled([{ id: 1, wordIds: [TABERU] }])] });
    readable({ 1: TABERU }, ['食']);
    const key = `${TABERU}:しょく:reading`;

    const [scene] = (await pickScenes(db, [request({ key })], reader())).get(key) ?? [];

    expect(scene?.segment.textJa.tokens).toMatchObject([{ s: '食1', r: 'ショク' }]);
  });

  it('falls back to exact surface matching for unattributed writing numerals and skips split surnames', async () => {
    const key = `1160820:ひとつ:writing`;
    db.query
      .mockResolvedValueOnce([{ word_id: 1160820, forms: ['一つ', 'ひとつ'] }])
      .mockResolvedValueOnce([{ word_id: 1160820, glosses: [{ text: 'one' }] }]);
    msearch
      .mockResolvedValueOnce({ responses: [{ status: 200, hits: { hits: [] } }] })
      .mockResolvedValueOnce({ responses: [sampled([{ id: 7, wordIds: [], text: '一つ聞こう' }])] });
    vi.spyOn(Media, 'getMediaInfoMap').mockResolvedValue({ results: new Map() } as never);
    search.mockResolvedValue({ hits: { hits: [{ _id: '7', _source: {} }] } });
    vi.spyOn(SegmentResponse, 'buildSearchResultSegments').mockReturnValue({
      segments: [
        {
          id: 7,
          publicId: 's7',
          mediaPublicId: 'm',
          textJa: {
            content: '一つ聞こう',
            tokens: [{ s: '一つ', d: '一', r: 'ヒトツ', b: 0, e: 2, posLabel: 'Counter' }],
          },
        },
      ],
      mediaMap: { m: { publicId: 'm' } },
    } as never);
    attribute.mockResolvedValue(new Map());

    const scenes = (await pickScenes(db, [request({ key, wordId: 1160820 })], reader())).get(key) ?? [];
    expect(scenes).toHaveLength(1);
    expect(scenes[0]?.wordTokens).toEqual([0]);
  });

  describe('for a word that no sentence counts', () => {
    const HAI = { id: 1010080, pos: ['int'], forms: ['はい'], glosses: [{ text: 'yes' }] };
    const YON = { id: 1579470, pos: ['num'], forms: ['四', 'よん'], glosses: [{ text: 'four' }] };
    const yes = { s: 'はい', d: 'はい', r: 'ハイ', b: 0, e: 2, kind: 'word', pt: 'intj' };
    const four = (s: string, r: string) => ({ s, d: s, r, b: 0, e: s.length, kind: 'counter', pt: 'noun' });

    /** The usual search finds nothing, and the one for these words finds the sentences with these tokens. */
    const said = (word: typeof HAI, sentences: Record<number, object[]>) => {
      const all = Object.entries(sentences);
      db.query.mockImplementation(async (sql: string) =>
        sql.includes('glosses') ? [word] : [{ word_id: word.id, forms: word.forms }],
      );
      const found = sampled(all.map(([id]) => ({ id: Number(id), wordIds: [] })));
      for (const [i, hit] of found.hits.hits.entries()) Object.assign(hit._source, { tokens: all[i]?.[1] });
      msearch.mockResolvedValueOnce({ responses: [sampled([])] }).mockResolvedValueOnce({ responses: [found] });
      vi.spyOn(Media, 'getMediaInfoMap').mockResolvedValue({ results: new Map() } as never);
      search.mockResolvedValue({ hits: { hits: all.map(([id]) => ({ _id: id, _source: {} })) } });
      vi.spyOn(SegmentResponse, 'buildSearchResultSegments').mockReturnValue({
        segments: all.map(([id, tokens]) => ({
          id: Number(id),
          publicId: `s${id}`,
          mediaPublicId: 'm',
          textJa: { content: 'x', tokens },
        })),
        mediaMap: { m: { publicId: 'm' } },
      } as never);
      attribute.mockResolvedValue(new Map());
    };
    const pick = async (key: string, more: Partial<SceneRequest> = {}) =>
      (await pickScenes(db, [request({ key, wordId: Number(key.split(':')[0]), ...more })], reader())).get(key);

    it('is one where it is said, with it marked', async () => {
      said(HAI, { 1: [{ ...yes, pt: 'noun' }], 2: [{ ...yes, s: 'え' }, yes] });
      expect(await pick(`${HAI.id}:はい:reading`)).toMatchObject([{ segment: { publicId: 's2' }, wordTokens: [1] }]);
      const { filter } = msearch.mock.calls[1]![0].searches[1].query.function_score.query.bool;
      expect(filter).toContainEqual({ terms: { wordSurfaces: ['はい'] } });
    });

    it('has a number with what it counts, and leaves how both are read', async () => {
      const years = four('四歳', 'ヨンサイ');
      const guess = [
        { ...four('四', 'ヨン'), kind: 'word', posLabel: 'Numeric' },
        { ...yes, s: '年間', r: 'ネンカン', b: 1, e: 3, pt: 'suf' },
      ];
      said(YON, { 1: [four('四人', 'ヨニン')], 2: guess, 3: [years] });
      const [scene] = (await pick(`${YON.id}:よん:reading`)) ?? [];
      expect(scene).toMatchObject({ segment: { publicId: 's3', textJa: { tokens: [years] } }, wordTokens: [0] });
    });

    it('has it marked too in the scene that its card has already', async () => {
      said(HAI, { 5: [yes] });
      expect(await pick(`${HAI.id}:はい:reading`, { segmentId: 5 })).toMatchObject([{ wordTokens: [0] }]);
      expect(msearch).not.toHaveBeenCalled();
    });

    it('is not looked for like this to write it', async () => {
      said(YON, { 1: [four('四歳', 'ヨンサイ')] });
      msearch.mockReset().mockResolvedValue({ responses: [sampled([])] });
      expect(await pick(`${YON.id}:よん:writing`)).toBeUndefined();
      expect(msearch).toHaveBeenCalledTimes(2);
    });

    it('is counted like this only when the sentences do not count it', async () => {
      said(HAI, {});
      const scenes = () => countScenes(db, reader().user, { wordId: HAI.id, reading: 'はい' });
      count.mockReset().mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 628 });
      expect(await scenes()).toBe(628);
      count.mockReset().mockResolvedValue({ count: 12 });
      expect(await scenes()).toBe(12);
      expect(count).toHaveBeenCalledTimes(1);
    });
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
