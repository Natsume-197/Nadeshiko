import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Media } from '@app/models';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { type SeedWord, seedTitle, seedWords } from '../../helpers/studyFixtures';

const search = vi.hoisted(() => vi.fn());
const requestEpisodeFiguresRefresh = vi.hoisted(() => vi.fn());
vi.mock('@config/elasticsearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@config/elasticsearch')>()),
  client: { search },
}));
vi.mock('@app/workers/episodeFiguresQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/workers/episodeFiguresQueue')>()),
  requestEpisodeFiguresRefresh,
}));

import { TitleCorpusBuilder } from '@app/services/media/titleInsights';
import { pendingSentences, storedSentences, storeSentences } from '@app/services/study/showSentences';
import { resetStudySourceCaches, showWords, storyWords } from '@app/services/study/sources';
import { unlockOrder } from '@app/services/study/unlock';

setupTestSuite();

const word = (id: number, kana: string, more: Partial<SeedWord> = {}): SeedWord => ({ id, kana: [kana], ...more });
const WA = word(900, 'は', { pos: ['prt'] });
const [A, B, C] = [
  word(901, 'あ', { kanji: ['亜'], pos: ['v1'], rank: 30 }),
  word(902, 'い', { rank: 20_000 }),
  word(903, 'う', { kanji: ['兎'] }),
] as const;
/** The words of each sentence, by episode. */
const SAID: Record<number, number[][]> = {
  1: [[A.id, WA.id, B.id], [WA.id], [B.id]],
  // Later episodes can be numbered with a gap.
  300: [[C.id, A.id], [C.id], [], [C.id]],
};
const corpusOf = (said: Record<number, number[][]>) => {
  const title = new TitleCorpusBuilder();
  for (const [episode, sentences] of Object.entries(said)) for (const ids of sentences) title.add(Number(episode), ids);
  return title.build(new Map());
};

let show: Media;
beforeEach(async () => {
  vi.clearAllMocks();
  resetStudySourceCaches();
  await seedWords([WA, A, B, C]);
  ({ media: show } = await seedTitle());
});
const store = (said = SAID) => storeSentences(TestDataSource, show.id, corpusOf(said));
const words = async (episode: number | null) => {
  const { ids, times, kana, ranks } = await showWords(TestDataSource, { mediaId: show.id, episode });
  return { ids, times: [...times], kana: [...kana], ranks: [...ranks] };
};

describe('the stored sentences of a title', () => {
  it('give its words, of all of it or of an episode, without a search', async () => {
    await store();
    expect(await words(null)).toEqual({
      ids: [C.id, A.id, B.id],
      times: [3, 2, 2],
      kana: [0, 0, 1],
      ranks: [0, 30, 20_000],
    });
    expect(await words(1)).toEqual({ ids: [B.id, A.id], times: [2, 1], kana: [1, 0], ranks: [20_000, 30] });
    expect(await words(300)).toMatchObject({ ids: [C.id, A.id], times: [3, 1] });
    expect(await words(2)).toMatchObject({ ids: [] });
    expect(search).not.toHaveBeenCalled();
  });

  it('give the order in which they come up, and the one that opens the most', async () => {
    await store();
    const story = async (episode: number | null) => [
      ...(await storyWords(TestDataSource, { mediaId: show.id, episode })),
    ];
    expect([await story(null), await story(300)]).toEqual([
      [A.id, B.id, C.id],
      [C.id, A.id],
    ]);
    const order = async (episode: number | null) =>
      unlockOrder(TestDataSource, 1, new Set(), { mediaId: show.id, episode });
    // The particle does not count, nor the two sentences without a word to study.
    expect(await order(null)).toMatchObject({ total: 5, words: Int32Array.of(C.id, A.id, B.id) });
    expect(await order(1)).toMatchObject({ total: 2, after: Int32Array.of(1, 2) });
    expect(search).not.toHaveBeenCalled();
  });

  it('are read again once they are stored anew', async () => {
    await store();
    const before = await storedSentences(TestDataSource, show.id);
    await store({ 1: [[B.id]] });
    expect(await words(null)).toMatchObject({ ids: [B.id] });
    expect((await storedSentences(TestDataSource, show.id))?.at).not.toBe(before?.at);
  });

  it('are still served when the dictionary changed, and asked for again', async () => {
    await store();
    await TestDataSource.query(`UPDATE "MediaStudySentences" SET figures_key = 'v1:old' WHERE media_id = $1`, [
      show.id,
    ]);
    expect(await words(null)).toMatchObject({ times: [3, 2, 2] });
    expect(requestEpisodeFiguresRefresh).toHaveBeenCalledWith('stale', [show.id]);
    expect(await pendingSentences(TestDataSource)).toContain(show.id);
    await store();
    expect(await pendingSentences(TestDataSource)).not.toContain(show.id);
  });

  it('are none when they were never stored, are of another version, or are broken', async () => {
    expect(await storedSentences(TestDataSource, show.id)).toBeNull();
    await store();
    const set = (column: string, value: unknown) =>
      TestDataSource.query(
        `UPDATE "MediaStudySentences" SET ${column} = $2, computed_at = clock_timestamp() WHERE media_id = $1`,
        [show.id, value],
      );
    await set('data', Buffer.from([1, 9]));
    expect(await storedSentences(TestDataSource, show.id)).toBeNull();
    await set('data', Buffer.from([7]));
    expect(await storedSentences(TestDataSource, show.id)).toBeNull();
    await set('figures_key', 'v0:old');
    expect(await storedSentences(TestDataSource, show.id)).toBeNull();
  });

  it('of many titles look each word up once, and give the same as one by one', async () => {
    const { media: other } = await seedTitle();
    const titles: Array<[number, typeof SAID]> = [
      [show.id, SAID],
      [other.id, { 1: [[B.id, WA.id], [A.id]] }],
    ];
    const stored = async () =>
      (await TestDataSource.query('SELECT media_id, data FROM "MediaStudySentences" ORDER BY media_id')) as unknown[];
    for (const [id, said] of titles) await storeSentences(TestDataSource, id, corpusOf(said));
    const oneByOne = await stored();
    const query = vi.spyOn(TestDataSource, 'query');
    const asked = () =>
      query.mock.calls
        .filter(([sql]) => sql.includes('FROM dict.word w'))
        .map(([, values]) => (values as [number[]])[0].toSorted());

    const pass = { key: '', known: new Map() };
    for (const [id, said] of titles) await storeSentences(TestDataSource, id, corpusOf(said), pass);

    expect(asked()).toEqual([[WA.id, A.id, B.id, C.id]]);
    expect(await stored()).toEqual(oneByOne);

    // With another dictionary nothing of before counts.
    pass.key = 'old';
    pass.known.set(A.id, null);
    await storeSentences(TestDataSource, show.id, corpusOf(SAID), pass);
    expect(asked()).toHaveLength(2);
    expect(await stored()).toEqual(oneByOne);
    query.mockRestore();
  });

  it('are not stored for a title that was deleted meanwhile', async () => {
    await storeSentences(TestDataSource, 2_000_000_000, corpusOf(SAID));
    expect(await storedSentences(TestDataSource, 2_000_000_000)).toBeNull();
  });
});
