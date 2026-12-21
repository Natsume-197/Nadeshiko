import { describe, expect, it, vi } from 'vitest';
import {
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_MODEL,
  buildEmbeddingText,
  embedBatch,
} from '@app/services/media/similarity/embedder';

const { pipeline, extractor, env } = vi.hoisted(() => {
  const extractor = vi.fn();
  return { extractor, pipeline: vi.fn(async () => extractor), env: {} as { cacheDir?: string } };
});
vi.mock('@huggingface/transformers', () => ({ env, pipeline }));

/** A fake model: each text becomes a 2-dimensional vector holding its batch position and its length. */
function answerWithPositions() {
  extractor.mockImplementation(async (texts: string[]) => ({
    dims: [texts.length, 2],
    data: Float32Array.from(texts.flatMap((text, i) => [i, text.length])),
  }));
}

describe('embedBatch', () => {
  it('does not load the model for an empty batch', async () => {
    expect(await embedBatch([])).toEqual([]);
    expect(pipeline).not.toHaveBeenCalled();
  });

  it('loads the quantized model once, prefixes every text for symmetric search, and splits small batches', async () => {
    answerWithPositions();
    const texts = Array.from({ length: 17 }, (_, i) => `title ${i}`);

    const vectors = await embedBatch(texts);
    await embedBatch(['one more']);

    expect(pipeline).toHaveBeenCalledTimes(1);
    expect(pipeline).toHaveBeenCalledWith(
      'feature-extraction',
      EMBEDDING_MODEL,
      expect.objectContaining({
        dtype: 'q8',
        session_options: expect.objectContaining({ intraOpNumThreads: 1, enableCpuMemArena: false }),
      }),
    );
    expect(env.cacheDir).toMatch(/nadeshiko-hf-models$/);

    expect(EMBEDDING_BATCH_SIZE).toBe(4);
    expect(extractor.mock.calls.map(([batch]) => batch.length)).toEqual([4, 4, 4, 4, 1, 1]);
    expect(extractor.mock.calls[0]![0][0]).toBe('query: title 0');
    expect(extractor.mock.calls[0]![1]).toEqual({ pooling: 'mean', normalize: true });

    expect(vectors).toHaveLength(17);
    expect(Array.from(vectors[0]!)).toEqual([0, 'query: title 0'.length]);
    expect(Array.from(vectors[15]!)).toEqual([3, 'query: title 15'.length]);
    // The 17th text starts the fifth batch, so it is first in that batch.
    expect(Array.from(vectors[16]!)).toEqual([0, 'query: title 16'.length]);
  });
});

describe('buildEmbeddingText', () => {
  it('joins the distinct titles, metadata and a shortened description, skipping blanks', () => {
    const text = buildEmbeddingText({
      nameEn: 'Frieren',
      nameRomaji: ' Frieren ',
      nameJa: '葬送のフリーレン',
      category: 'ANIME',
      genres: ['Adventure', ' ', 'Drama'],
      tags: ['Iyashikei'],
      studio: null,
      description: `An elf   mage\nlooks back. ${'x'.repeat(800)}`,
    });

    const head = 'Frieren / 葬送のフリーレン. ANIME. Adventure, Drama. Iyashikei. An elf mage looks back. ';
    expect(text.startsWith(head)).toBe(true);
    expect(text.length).toBeLessThan(800);
  });

  it('is empty when there is nothing to describe', () => {
    expect(buildEmbeddingText({})).toBe('');
  });
});
