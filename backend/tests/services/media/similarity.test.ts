import { describe, expect, test } from 'vitest';
import {
  type MediaWork,
  buildIdf,
  cosineDot,
  embeddingSimilarity,
  normalizeGenre,
  normalizeStudio,
  rankSimilarWorks,
  similarity,
} from '@app/services/media/similarity/scorer';
import { buildEmbeddingText, hashEmbeddingInput, toEmbeddingInput } from '@app/services/media/similarity/embedder';
import { selectAniListTags } from '@app/services/media/tags';

function work(id: number, over: Partial<MediaWork> = {}): MediaWork {
  return {
    id,
    category: 'ANIME',
    genres: new Set<string>(),
    studio: null,
    avgDifficulty: null,
    engagedUserIds: new Set<number>(),
    ...over,
  };
}

describe('media similarity scorer (Nanahoshi port)', () => {
  test('maps multilingual-e5-small cosine onto the [0.78, 0.92] discriminating band', () => {
    expect(embeddingSimilarity(0.75)).toBe(0);
    expect(embeddingSimilarity(0.78)).toBe(0);
    expect(embeddingSimilarity(0.85)).toBeCloseTo(0.5, 4);
    expect(embeddingSimilarity(0.92)).toBe(1);
    expect(embeddingSimilarity(0.99)).toBe(1);
  });

  test('weights rare genres above broad genres via IDF scaling', () => {
    const works = [
      work(1, { genres: new Set(['comedy', 'music']) }),
      work(2, { genres: new Set(['comedy', 'music']) }),
      work(3, { genres: new Set(['comedy']) }),
      work(4, { genres: new Set(['comedy']) }),
      work(5, { genres: new Set(['comedy']) }),
      work(6, { genres: new Set(['comedy']) }),
    ];
    const idf = buildIdf(works);
    const ctx = { idf, embeddingCos: null };

    const rarePair = similarity(works[0]!, works[1]!, ctx);
    const broadPair = similarity(works[2]!, works[3]!, ctx);

    expect(rarePair.components.genre).toBeGreaterThan(broadPair.components.genre);
    expect(rarePair.score).toBeGreaterThan(broadPair.score);
    expect(rarePair.reason).toBe('shared_genres');
  });

  test('renormalizes weights when embeddings are unavailable and uses studio/co-occurrence signals', () => {
    const a = work(1, {
      genres: new Set(['drama']),
      studio: 'kyoto animation',
      engagedUserIds: new Set([10, 20, 30]),
    });
    const sameStudio = work(2, {
      genres: new Set(['drama']),
      studio: 'kyoto animation',
      engagedUserIds: new Set([10]), // only 1 shared user -> below MIN_CO_USERS (2)
    });
    const coocOnly = work(3, {
      genres: new Set(['drama']),
      studio: 'bones',
      engagedUserIds: new Set([10, 20, 30]),
    });

    const idf = buildIdf([a, sameStudio, coocOnly]);
    const ctx = { idf, embeddingCos: null };

    const studioRes = similarity(a, sameStudio, ctx);
    const coocRes = similarity(a, coocOnly, ctx);

    expect(studioRes.components.studio).toBe(1);
    expect(studioRes.components.cooc).toBe(0);
    expect(studioRes.reason).toBe('same_studio');

    expect(coocRes.components.cooc).toBe(1);
    expect(coocRes.reason).toBe('readers_also_liked');
  });

  test('penalizes cross-category matches while keeping strong semantic matches rankable', () => {
    const anime = work(1, { category: 'ANIME', genres: new Set(['fantasy', 'mystery']) });
    const sameCat = work(2, { category: 'ANIME', genres: new Set(['fantasy', 'mystery']) });
    const audiobook = work(3, { category: 'AUDIOBOOK', genres: new Set(['fantasy', 'mystery']) });

    const idf = buildIdf([anime, sameCat, audiobook]);
    const ctx = {
      idf,
      embeddingCos: () => 0.9,
    };

    const sSame = similarity(anime, sameCat, ctx);
    const sCross = similarity(anime, audiobook, ctx);

    expect(sSame.reason).toBe('similar_content');
    expect(sCross.score).toBeCloseTo(sSame.score * 0.65, 5);
  });

  test('scores distinctive Japanese script vocabulary overlap via TF-IDF and drops ubiquitous words', () => {
    const commonWord = 1;
    const musicA = 101;
    const musicB = 102;
    const battleA = 201;
    const works = [
      work(1, {
        vocabCounts: new Map([
          [commonWord, 500],
          [musicA, 40],
          [musicB, 25],
        ]),
      }),
      work(2, {
        vocabCounts: new Map([
          [commonWord, 480],
          [musicA, 35],
          [musicB, 20],
        ]),
      }),
      work(3, {
        vocabCounts: new Map([
          [commonWord, 510],
          [battleA, 60],
        ]),
      }),
      work(4, { vocabCounts: new Map([[commonWord, 490]]) }),
      work(5, { vocabCounts: new Map([[commonWord, 450]]) }),
      work(6, { vocabCounts: new Map([[commonWord, 470]]) }),
      work(7, { vocabCounts: new Map([[commonWord, 460]]) }),
      work(8, { vocabCounts: new Map([[commonWord, 440]]) }),
    ];
    const idf = buildIdf(works);
    expect(idf.vocab.has(commonWord)).toBe(false);
    expect(idf.vocab.has(musicA)).toBe(true);

    const musicPair = similarity(works[0]!, works[1]!, { idf, embeddingCos: null });
    const unrelatedPair = similarity(works[0]!, works[2]!, { idf, embeddingCos: null });

    expect(musicPair.components.vocab).toBeGreaterThan(0.95);
    expect(musicPair.reason).toBe('similar_vocabulary');
    expect(unrelatedPair.components.vocab).toBe(0);
  });

  test('ranks top-K similar works deterministically and filters weak pairs', () => {
    const works = [
      work(1, { genres: new Set(['sci-fi', 'thriller']), studio: 'madhouse' }),
      work(2, { genres: new Set(['sci-fi', 'thriller']), studio: 'madhouse' }),
      work(3, { genres: new Set(['romance']) }),
    ];
    const idf = buildIdf(works);
    const ranked = rankSimilarWorks(works, { idf, embeddingCos: null });

    expect(ranked.get(1)?.map((c) => c.candidateMediaId)).toEqual([2]);
    expect(ranked.get(3)).toEqual([]);
  });

  test('normalizes text helpers and builds deterministic embedding inputs', () => {
    expect(normalizeGenre('  Slice of Life ')).toBe('slice of life');
    expect(normalizeStudio('  MAPPA ')).toBe('mappa');
    expect(normalizeStudio('   ')).toBeNull();
    expect(cosineDot([1, 0], [1, 0])).toBe(1);

    const text = buildEmbeddingText({
      nameEn: 'Bocchi the Rock!',
      nameRomaji: 'Bocchi the Rock!',
      nameJa: 'ぼっち・ざ・ろっく！',
      category: 'ANIME',
      genres: ['Comedy', 'Music'],
      studio: 'CloverWorks',
      description: '  A shy guitarist joins a band.  ',
    });
    expect(text).toContain('Bocchi the Rock! / ぼっち・ざ・ろっく！');
    expect(text).toContain('Comedy, Music');
    expect(toEmbeddingInput(text)).toBe(`query: ${text}`);
    expect(hashEmbeddingInput(text)).toHaveLength(32);
  });

  test('filters spoiler and low-rank AniList tags while preserving rank order', () => {
    const tags = selectAniListTags([
      { name: 'Band', rank: 96, isMediaSpoiler: false, isGeneralSpoiler: false },
      { name: 'Plot Twist', rank: 99, isMediaSpoiler: true, isGeneralSpoiler: false },
      { name: 'Ending Spoiler', rank: 95, isMediaSpoiler: false, isGeneralSpoiler: true },
      { name: 'Rock Music', rank: 89, isMediaSpoiler: false, isGeneralSpoiler: false },
      { name: 'Weak Tag', rank: 40, isMediaSpoiler: false, isGeneralSpoiler: false },
      { name: 'band', rank: 70, isMediaSpoiler: false, isGeneralSpoiler: false },
    ]);
    expect(tags).toEqual(['Band', 'Rock Music']);
  });
});
