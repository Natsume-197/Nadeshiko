import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Media } from '@app/models/Media';
import { Segment, SegmentStatus, type SlimToken } from '@app/models/Segment';
import { pendingMediaNames, refreshAllMediaNames, refreshMediaNames } from '@app/services/mediaNames/refresh';
import { forgetNameByHand, loadTitleNames, setNameByHand } from '@app/services/mediaNames/store';
import { loadFixtures } from '../../fixtures/loader';
import { parsed } from '../../helpers/nameFixtures';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

setupTestSuite();

let media: Media;
let position: number;
const anilist = vi.fn();

async function addSentence(words: string, english: string, over: Partial<Segment> = {}): Promise<Segment> {
  position += 1;
  const tokens = parsed(words);
  return Object.assign(new Segment(), {
    uuid: `names-${position}-${Math.random()}`,
    position,
    status: SegmentStatus.ACTIVE,
    startTimeMs: position * 1000,
    endTimeMs: position * 1000 + 900,
    contentJa: tokens.map(({ s }) => s).join(''),
    contentEn: english,
    contentEs: english,
    contentEnMt: false,
    contentEsMt: false,
    contentRating: 'SAFE',
    ratingAnalysis: { scores: {}, tags: {} },
    storage: 'R2',
    hashedId: `names-${position}-${Math.random()}`,
    mediaId: media.id,
    episode: 1,
    storageBasePath: '/test',
    tokens,
    parserVersion: 'nadeshiko-test',
    ...over,
  }).save();
}

const wordsOf = async ({ id }: Segment): Promise<string> =>
  ((await Segment.findOneByOrFail({ id })).tokens as SlimToken[]).map(({ s, r }) => `${s}:${r}`).join(' ');

const listed = async (): Promise<Array<{ surface: string; reading: string; status: string; source: string }>> =>
  TestDataSource.query(
    'SELECT surface, reading, status, source FROM "MediaName" WHERE media_id = $1 ORDER BY surface',
    [media.id],
  );

const characters = (names: Array<{ native: string; first: string; last: string | null }>, hasNextPage = false) =>
  new Response(
    JSON.stringify({
      data: {
        Page: {
          media: [{ id: 101, characters: { pageInfo: { hasNextPage }, nodes: names.map((name) => ({ name })) } }],
        },
      },
    }),
  );

beforeEach(async () => {
  position = 0;
  anilist.mockReset();
  vi.stubGlobal('fetch', anilist);
  media = (await loadFixtures(['mediaWithEpisode'])).media.testShow as Media;
  await TestDataSource.query('DELETE FROM "MediaExternalId" WHERE media_id = $1', [media.id]);
  const furigana = [
    ['光', 'ひかる', 'jmnedict-furigana', [{ text: '光', ruby: 'ひかる' }]],
    ['光', 'ひかり', 'jmdict-furigana', [{ text: '光', ruby: 'ひかり' }]],
    ['照る', 'てる', 'jmdict-furigana', [{ text: '照', ruby: 'てる' }]],
    ['橋', 'はし', 'jmdict-furigana', [{ text: '橋', ruby: 'はし' }]],
  ] as const;
  for (const [text, reading, source, segments] of furigana) {
    await TestDataSource.query(
      `INSERT INTO dict.furigana (text, reading, source, segments) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT DO NOTHING`,
      [text, reading, source, JSON.stringify(segments)],
    );
  }
  for (let i = 0; i < 40; i++) await addSentence('今日:キョウ は:ハ', `today ${i} is fine`);
});

afterEach(() => vi.unstubAllGlobals());

async function linkToAniList(): Promise<void> {
  await TestDataSource.query(
    `INSERT INTO "MediaExternalId" (media_id, source, external_id) VALUES ($1, 'ANILIST', '101')`,
    [media.id],
  );
}

describe('refreshing a title’s names', () => {
  it('corrects the sentences that have the name, and says which', async () => {
    const said = [];
    for (let i = 0; i < 4; i++) said.push(await addSentence('光:ヒカリ さん:サン', `Is that Hikaru ${i}?`));
    const other = await addSentence('今日:キョウ', 'today');

    const changed = await refreshMediaNames(TestDataSource, media.id);

    expect(changed.sort()).toEqual(said.map(({ id }) => id).sort());
    expect(await wordsOf(said[0] as Segment)).toBe('光:ヒカル さん:サン');
    expect(await wordsOf(other)).toBe('今日:キョウ');
    expect(await listed()).toEqual([{ surface: '光', reading: 'ひかる', status: 'active', source: 'translation' }]);
    const noted: Array<{ segment_id: number }> = await TestDataSource.query(
      'SELECT segment_id FROM "SegmentTokenChange" WHERE segment_id = ANY($1::int[])',
      [[...changed, other.id]],
    );
    expect(noted.map((row) => row.segment_id).sort()).toEqual(changed.sort());

    expect(await refreshMediaNames(TestDataSource, media.id)).toEqual([]);
  });

  it('corrects earlier episodes when a later one makes the name clear', async () => {
    const early = await addSentence('照:テル 橋:ハシ さん:サン', 'He is here.');
    expect(await refreshMediaNames(TestDataSource, media.id)).toEqual([]);

    for (let i = 0; i < 4; i++) await addSentence('照:テル 橋:ハシ', `Is that Teruhashi ${i}?`);
    expect(await refreshMediaNames(TestDataSource, media.id)).toContain(early.id);
    expect(await wordsOf(early)).toBe('照橋:テルハシ さん:サン');
  });

  it('puts back what the parser said when the name is no longer clear', async () => {
    const said = [];
    for (let i = 0; i < 4; i++) said.push(await addSentence('照:テル 橋:ハシ', `Is that Teruhashi ${i}?`));
    await refreshMediaNames(TestDataSource, media.id);
    for (const segment of said) await Segment.update({ id: segment.id }, { contentEn: 'Who?', contentEs: '¿Quién?' });

    expect((await refreshMediaNames(TestDataSource, media.id)).sort()).toEqual(said.map(({ id }) => id).sort());
    expect((await Segment.findOneByOrFail({ id: said[0]?.id })).tokens).toEqual(parsed('照:テル 橋:ハシ'));
    expect(await listed()).toEqual([]);
  });

  it('lets a correction by hand win and stay, a rejection too, until it is forgotten', async () => {
    const said = [];
    for (let i = 0; i < 4; i++) said.push(await addSentence('光:ヒカリ', `Is that Hikaru ${i}?`));
    const [first] = said as [Segment];

    await setNameByHand(TestDataSource, media.id, '光', 'こう');
    await refreshMediaNames(TestDataSource, media.id);
    expect(await wordsOf(first)).toBe('光:コウ');
    expect(await listed()).toEqual([{ surface: '光', reading: 'こう', status: 'active', source: 'manual' }]);

    await setNameByHand(TestDataSource, media.id, '光', null);
    await refreshMediaNames(TestDataSource, media.id);
    expect(await wordsOf(first)).toBe('光:ヒカリ');
    expect((await loadTitleNames(TestDataSource, [media.id]))(media.id).size).toBe(0);

    await forgetNameByHand(TestDataSource, media.id, '光');
    await refreshMediaNames(TestDataSource, media.id);
    expect(await wordsOf(first)).toBe('光:ヒカル');
  });

  it('leaves deleted and unparsed sentences alone', async () => {
    for (let i = 0; i < 4; i++) await addSentence('光:ヒカリ', `Is that Hikaru ${i}?`);
    const deleted = await addSentence('光:ヒカリ', 'Is that Hikaru?', { status: SegmentStatus.DELETED });
    const unparsed = await addSentence('光:ヒカリ', 'Is that Hikaru?', { tokens: null });

    const changed = await refreshMediaNames(TestDataSource, media.id);
    expect(changed).toHaveLength(4);
    expect(changed).not.toContain(deleted.id);
    expect(changed).not.toContain(unparsed.id);
  });

  it('takes the characters of its AniList entry, and keeps them while AniList does not answer', async () => {
    await linkToAniList();
    const said = await addSentence('照:テル 橋:ハシ', 'He is here.');
    anilist.mockResolvedValueOnce(characters([{ native: '照橋', first: 'Teruhashi', last: null }]));
    await refreshMediaNames(TestDataSource, media.id);
    expect(await wordsOf(said)).toBe('照橋:テルハシ');

    // Fresh: not asked again.
    await refreshMediaNames(TestDataSource, media.id);
    expect(anilist).toHaveBeenCalledTimes(1);

    await TestDataSource.query(
      `UPDATE "MediaNameBuild" SET characters_at = now() - interval '30 days' WHERE media_id = $1`,
      [media.id],
    );
    anilist.mockResolvedValueOnce(new Response('', { status: 500 }));
    expect(await refreshMediaNames(TestDataSource, media.id)).toEqual([]);
    expect(anilist).toHaveBeenCalledTimes(2);
    expect(await wordsOf(said)).toBe('照橋:テルハシ');
  });

  it('lists the titles to look at: new ones, and those with new sentences when asked', async () => {
    const pending = async (changed: boolean) =>
      (await pendingMediaNames(TestDataSource, { changed })).includes(media.id);
    expect(await pending(false)).toBe(true);
    await refreshMediaNames(TestDataSource, media.id);
    expect(await pending(false)).toBe(false);

    await TestDataSource.query(`UPDATE "MediaNameBuild" SET built_at = now() - interval '1 day' WHERE media_id = $1`, [
      media.id,
    ]);
    expect(await pending(false)).toBe(false);
    expect(await pending(true)).toBe(true);
  });

  it('carries on with the other titles when one fails, and hands over what changed', async () => {
    for (let i = 0; i < 4; i++) await addSentence('光:ヒカリ', `Is that Hikaru ${i}?`);
    const onChanged = vi.fn(async () => undefined);
    const result = await refreshAllMediaNames(TestDataSource, [media.id, -1], { pauseMs: 0, onChanged });
    expect(result).toEqual({ titles: 2, sentences: 4, failed: 0 });
    expect(onChanged).toHaveBeenCalledTimes(1);

    await setNameByHand(TestDataSource, media.id, '光', null);
    onChanged.mockRejectedValueOnce(new Error('queue down'));
    expect(await refreshAllMediaNames(TestDataSource, [media.id], { pauseMs: 0, onChanged })).toMatchObject({
      failed: 1,
    });
  });
});
