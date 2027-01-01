import type { Hash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { CategoryType, Media, SegmentStorage } from '@app/models';
import { storeSentences } from '@app/services/study/showSentences';
import { TitleCorpusBuilder } from '@app/services/media/titleInsights';
import {
  EPISODE_WORDS,
  episodeWordsPart,
  GRAMMAR_FIGURES,
  pendingStoredFigures,
  readStoredFigures,
  REFERENCE_INSIGHTS,
  REFERENCE_MINUTES,
  refreshAllStoredFigures,
  refreshStoredFigures,
  servedFigures,
  storeFigures,
  TITLE_WORDS,
} from '@app/services/media/storedFigures';

const { grammarCounts, loadTitleCorpus, titleInsights, episodeMinutes, episodeWords, titleWords } = vi.hoisted(() => ({
  grammarCounts: vi.fn(),
  loadTitleCorpus: vi.fn(),
  titleInsights: vi.fn(),
  episodeMinutes: vi.fn(),
  episodeWords: vi.fn(),
  titleWords: vi.fn(),
}));
vi.mock('@app/services/media/grammarCounts', () => ({ grammarCounts }));
vi.mock('@app/services/media/titleInsights', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/titleInsights')>()),
  loadTitleCorpus,
  titleInsights,
  episodeMinutes,
}));
vi.mock('@app/services/media/episodePrep', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/episodePrep')>()),
  episodeWords,
}));

vi.mock('@app/services/media/titleWords', () => ({ titleWords }));

setupTestSuite();

const COUNTS = { sentences: 40, counts: [{ slug: 'te-iru', count: 12 }] };
const INSIGHTS = { coverage: [], goals: [], episodes: [{ episode: 1, fresh: 3 }], curve: [] };
const MINUTES = { minutes: [{ minute: 0, counts: [1, 0, 0], clips: ['abc'] }] };
const WORDS = { episode: 2, segments: 5, durationMs: 60_000, words: [], unlisted: [] };

async function title(slug: string): Promise<Media> {
  return Media.create({
    nameJa: 'テスト',
    nameRomaji: slug,
    nameEn: slug,
    slug,
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: [],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    studio: 'Studio',
    seasonName: 'WINTER',
    seasonYear: 2024,
    category: CategoryType.ANIME,
    segmentCount: 0,
    version: '1',
    storageBasePath: `/${slug}`,
    hashSalt: 'salt',
  }).save();
}

beforeEach(() => {
  grammarCounts.mockReset().mockResolvedValue(COUNTS);
  loadTitleCorpus.mockReset().mockResolvedValue(new TitleCorpusBuilder().build(new Map()));
  titleInsights.mockReset().mockImplementation(async (...[, , , corpus]: unknown[]) => {
    await (corpus as () => Promise<unknown>)();
    return INSIGHTS;
  });
  episodeMinutes.mockReset().mockResolvedValue(MINUTES);
  episodeWords.mockReset().mockResolvedValue(WORDS);
  titleWords.mockReset().mockResolvedValue({ ids: [7], sentences: [3] });
});

describe('stored title figures', () => {
  it('stores grammar counts with the title’s distinct kanji, current until its inputs change', async () => {
    const media = await title('stored-grammar');

    expect(await readStoredFigures(TestDataSource, GRAMMAR_FIGURES, media.id)).toBeNull();
    await storeFigures(TestDataSource, GRAMMAR_FIGURES, media.id);

    expect(await readStoredFigures(TestDataSource, GRAMMAR_FIGURES, media.id)).toEqual({
      data: { ...COUNTS, uniqueKanji: 0 },
      current: true,
    });
  });

  it('builds the reference charts for a reader who knows the 1,000 most frequent words', async () => {
    const media = await title('stored-insights');

    await storeFigures(TestDataSource, REFERENCE_INSIGHTS, media.id);

    expect(titleInsights).toHaveBeenCalledWith(media.id, expect.any(Set), new Set(), expect.any(Function));
    expect((await readStoredFigures(TestDataSource, REFERENCE_INSIGHTS, media.id))?.data).toEqual(INSIGHTS);
  });

  it('keeps one row per episode and language for per-episode figures', async () => {
    const media = await title('stored-episode-rows');

    await storeFigures(TestDataSource, REFERENCE_MINUTES, media.id, '3');
    await storeFigures(TestDataSource, EPISODE_WORDS, media.id, episodeWordsPart(2, 'es'));

    expect(episodeMinutes).toHaveBeenCalledWith(media.id, 3, expect.any(Set), new Set(), expect.any(Function));
    expect(episodeWords).toHaveBeenCalledWith(TestDataSource, media.id, 2, 'es');
    expect((await readStoredFigures(TestDataSource, EPISODE_WORDS, media.id, '2:es'))?.data).toEqual(WORDS);
    expect(await readStoredFigures(TestDataSource, EPISODE_WORDS, media.id, '2:en')).toBeNull();
  });

  it('removes a row once there is nothing to show', async () => {
    const media = await title('stored-gone');
    await storeFigures(TestDataSource, EPISODE_WORDS, media.id, '2:en');
    episodeWords.mockResolvedValue(null);

    expect(await storeFigures(TestDataSource, EPISODE_WORDS, media.id, '2:en')).toBeNull();
    expect(await readStoredFigures(TestDataSource, EPISODE_WORDS, media.id, '2:en')).toBeNull();
  });

  it('skips a title deleted while its figures were built', async () => {
    await expect(storeFigures(TestDataSource, GRAMMAR_FIGURES, 2_000_000_000)).resolves.toMatchObject(COUNTS);
    expect(await readStoredFigures(TestDataSource, GRAMMAR_FIGURES, 2_000_000_000)).toBeNull();
  });

  it('marks a row built against other inputs as out of date, and lists its title as pending', async () => {
    const fresh = await title('stored-fresh');
    const old = await title('stored-old');
    await storeFigures(TestDataSource, GRAMMAR_FIGURES, fresh.id);
    await storeFigures(TestDataSource, REFERENCE_INSIGHTS, fresh.id);
    await storeFigures(TestDataSource, TITLE_WORDS, fresh.id);
    await storeSentences(TestDataSource, fresh.id, await loadTitleCorpus());
    const unpacked = await title('stored-unpacked');
    for (const kind of [GRAMMAR_FIGURES, REFERENCE_INSIGHTS, TITLE_WORDS]) {
      await storeFigures<unknown>(TestDataSource, kind, unpacked.id);
    }
    await TestDataSource.query(
      `INSERT INTO "MediaStoredFigures" (media_id, kind, part, data, figures_key)
       VALUES ($1, 'grammar', '', '{}'::jsonb, 'v0:old')`,
      [old.id],
    );

    const pending = await pendingStoredFigures(TestDataSource);

    expect(pending).toEqual(expect.arrayContaining([old.id, unpacked.id]));
    expect(pending).not.toContain(fresh.id);
    expect((await readStoredFigures(TestDataSource, GRAMMAR_FIGURES, old.id))?.current).toBe(false);
  });

  it('rebuilds a title’s title-wide rows and only the episode rows it already has', async () => {
    const media = await title('stored-refresh');
    await storeFigures(TestDataSource, EPISODE_WORDS, media.id, '2:en');
    episodeWords.mockClear();

    expect(await refreshStoredFigures(TestDataSource, media.id)).toEqual({ failed: 0, kept: 0 });

    expect(grammarCounts).toHaveBeenCalledWith(media.id);
    expect(titleInsights).toHaveBeenCalledWith(media.id, expect.any(Set), new Set(), expect.any(Function));
    expect(titleWords).toHaveBeenCalledWith(media.id);
    expect(episodeWords).toHaveBeenCalledTimes(1);
    expect(episodeWords).toHaveBeenCalledWith(TestDataSource, media.id, 2, 'en');
    expect(episodeMinutes).not.toHaveBeenCalled();
    // The charts and the packed sentences come from one reading of the title.
    expect(loadTitleCorpus).toHaveBeenCalledTimes(1);
  });

  it('counts a title whose sentences cannot be read once for each thing made of them', async () => {
    const media = await title('stored-unread');
    loadTitleCorpus.mockRejectedValue(new Error('es down'));
    expect(await refreshStoredFigures(TestDataSource, media.id)).toEqual({ failed: 2, kept: 0 });
    expect(await readStoredFigures(TestDataSource, TITLE_WORDS, media.id)).not.toBeNull();
  });

  it('carries on past a row that fails, and counts titles with failures', async () => {
    const ok = await title('stored-pass-ok');
    const broken = await title('stored-pass-broken');
    grammarCounts.mockImplementation(async (mediaId: number) => {
      if (mediaId === broken.id) throw new Error('es down');
      return COUNTS;
    });

    const result = await refreshAllStoredFigures(TestDataSource, { onlyPending: true, pauseMs: 0 });

    expect(result.failed).toBe(1);
    expect(result.refreshed).toBeGreaterThanOrEqual(1);
    expect(await readStoredFigures(TestDataSource, GRAMMAR_FIGURES, ok.id)).not.toBeNull();
    expect(await readStoredFigures(TestDataSource, GRAMMAR_FIGURES, broken.id)).toBeNull();
    expect(await readStoredFigures(TestDataSource, REFERENCE_INSIGHTS, broken.id)).not.toBeNull();
  });
});

describe('a pass over episodes that someone opened', () => {
  const pass = () => ({ key: '', known: new Map() });
  /** What the title says, as `loadTitleCorpus` puts it in the hash. */
  let said = '';

  beforeEach(() => {
    said = 'its sentences';
    loadTitleCorpus.mockImplementation(async (_mediaId: number, hash?: Hash) => {
      hash?.update(said);
      return new TitleCorpusBuilder().build(new Map());
    });
  });

  async function opened(slug: string): Promise<Media> {
    const media = await title(slug);
    await storeFigures(TestDataSource, EPISODE_WORDS, media.id, '2:en');
    await storeFigures(TestDataSource, REFERENCE_MINUTES, media.id, '2');
    return media;
  }

  async function builtIn(run: () => Promise<unknown>): Promise<[words: number, minutes: number]> {
    episodeWords.mockClear();
    episodeMinutes.mockClear();
    await run();
    return [episodeWords.mock.calls.length, episodeMinutes.mock.calls.length];
  }

  it('builds them once, then keeps them while nothing changes, and the rest of the title is built as ever', async () => {
    const media = await opened('pass-same');

    expect(await refreshStoredFigures(TestDataSource, media.id, pass())).toEqual({ failed: 0, kept: 0 });
    grammarCounts.mockClear();
    expect(
      await builtIn(async () =>
        expect(await refreshStoredFigures(TestDataSource, media.id, pass())).toEqual({ failed: 0, kept: 2 }),
      ),
    ).toEqual([0, 0]);

    expect(grammarCounts).toHaveBeenCalledTimes(1);
    expect((await readStoredFigures(TestDataSource, EPISODE_WORDS, media.id, '2:en'))?.data).toEqual(WORDS);
  });

  it('builds them again when a sentence of the title changes', async () => {
    const media = await opened('pass-changed');
    await refreshStoredFigures(TestDataSource, media.id, pass());
    said = 'another sentence';
    const now = { ...WORDS, segments: 6 };
    episodeWords.mockResolvedValue(now);

    expect(await builtIn(() => refreshStoredFigures(TestDataSource, media.id, pass()))).toEqual([1, 1]);

    expect((await readStoredFigures(TestDataSource, EPISODE_WORDS, media.id, '2:en'))?.data).toEqual(now);
  });

  it('builds again a row made with another dictionary, frequency list or version', async () => {
    const media = await opened('pass-dictionary');
    await refreshStoredFigures(TestDataSource, media.id, pass());
    await TestDataSource.query(
      `UPDATE "MediaStoredFigures" SET figures_key = 'v1:before' WHERE media_id = $1 AND kind = 'episode-words'`,
      [media.id],
    );

    expect(await builtIn(() => refreshStoredFigures(TestDataSource, media.id, pass()))).toEqual([1, 0]);
  });

  it('builds again a row that failed, and the ones a visit stored', async () => {
    const media = await opened('pass-failed');
    await refreshStoredFigures(TestDataSource, media.id, pass());
    said = 'another sentence';
    episodeWords.mockRejectedValueOnce(new Error('es down'));
    expect(await refreshStoredFigures(TestDataSource, media.id, pass())).toEqual({ failed: 1, kept: 0 });
    await storeFigures(TestDataSource, REFERENCE_MINUTES, media.id, '2');

    expect(await builtIn(() => refreshStoredFigures(TestDataSource, media.id, pass()))).toEqual([1, 1]);
  });

  it('builds them all when the sentences cannot be read, and again the next time', async () => {
    const media = await opened('pass-unread');
    await refreshStoredFigures(TestDataSource, media.id, pass());
    loadTitleCorpus.mockRejectedValueOnce(new Error('es down'));

    expect(await builtIn(() => refreshStoredFigures(TestDataSource, media.id, pass()))).toEqual([1, 1]);
    expect(await builtIn(() => refreshStoredFigures(TestDataSource, media.id, pass()))).toEqual([1, 1]);
  });

  it('builds them always after a change to their title, which is not a pass', async () => {
    const media = await opened('pass-alone');
    await refreshStoredFigures(TestDataSource, media.id);

    expect(await builtIn(() => refreshStoredFigures(TestDataSource, media.id))).toEqual([1, 1]);
    expect(await refreshStoredFigures(TestDataSource, media.id, pass())).toEqual({ failed: 0, kept: 2 });
  });
});

describe('served figures', () => {
  let slots = 0;
  const run = <R>(fn: () => Promise<R>): Promise<R> => {
    slots++;
    return fn();
  };
  const onStale = vi.fn(async (_mediaId: number) => {});

  beforeEach(() => {
    slots = 0;
    onStale.mockClear();
  });

  it('builds a missing row once, inside the given slot, then reads it', async () => {
    const media = await title('served-missing');

    await servedFigures(TestDataSource, GRAMMAR_FIGURES, media.id, '', { onStale, run });
    await servedFigures(TestDataSource, GRAMMAR_FIGURES, media.id, '', { onStale, run });

    expect(slots).toBe(1);
    expect(grammarCounts).toHaveBeenCalledTimes(1);
    expect(onStale).not.toHaveBeenCalled();
  });

  it('serves an out-of-date row and asks for a rebuild', async () => {
    const media = await title('served-stale');
    await TestDataSource.query(
      `INSERT INTO "MediaStoredFigures" (media_id, kind, part, data, figures_key)
       VALUES ($1, 'reference-minutes', '4', $2::jsonb, 'v0:old')`,
      [media.id, JSON.stringify(MINUTES)],
    );

    const served = await servedFigures(TestDataSource, REFERENCE_MINUTES, media.id, '4', { onStale, run });

    expect(served).toEqual(MINUTES);
    expect(slots).toBe(0);
    expect(onStale).toHaveBeenCalledWith(media.id);
  });
});
