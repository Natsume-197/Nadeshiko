import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export const EMBEDDING_MODEL = 'Xenova/multilingual-e5-small';
/** The model's vector size, fixed in the vector index mapping (`vectorStore.ts`). */
export const EMBEDDING_DIMS = 384;
/** Texts per model call. Each call allocates activations for the whole batch at up to 512 tokens, so a small batch
 * keeps the peak inside the 768 MB the staging container allows (16 was killed there). */
export const EMBEDDING_BATCH_SIZE = 4;
const MAX_DESCRIPTION_CHARS = 700;

export interface EmbeddingTextInput {
  nameEn?: string | null;
  nameRomaji?: string | null;
  nameJa?: string | null;
  category?: string | null;
  genres?: readonly string[] | null;
  tags?: readonly string[] | null;
  studio?: string | null;
  description?: string | null;
}

export function buildEmbeddingText(media: EmbeddingTextInput): string {
  const titles = Array.from(
    new Set([media.nameEn, media.nameRomaji, media.nameJa].map((v) => v?.trim()).filter(Boolean)),
  ).join(' / ');
  const genres = (media.genres ?? [])
    .map((g) => g.trim())
    .filter(Boolean)
    .join(', ');
  const tags = (media.tags ?? [])
    .map((t) => t.trim())
    .filter(Boolean)
    .join(', ');
  const description = (media.description ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_DESCRIPTION_CHARS);

  return [titles, media.category?.trim(), genres, tags, media.studio?.trim(), description].filter(Boolean).join('. ');
}

export function hashEmbeddingInput(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32);
}

// e5 symmetric-similarity prefix; both sides use "query: "
export function toEmbeddingInput(text: string): string {
  return `query: ${text}`;
}

type Extractor = (
  texts: string[],
  opts: { pooling: 'mean'; normalize: boolean },
) => Promise<{ dims: number[]; data: Float32Array }>;

let extractorPromise: Promise<Extractor> | null = null;

async function loadExtractor(): Promise<Extractor> {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { env, pipeline } = await import('@huggingface/transformers');
      env.cacheDir = path.join(os.tmpdir(), 'nadeshiko-hf-models');
      const pipe = await pipeline('feature-extraction', EMBEDDING_MODEL, {
        dtype: 'q8',
        // One thread and no memory arena: the arena keeps the largest batch's buffers for the life of the process,
        // and every extra thread adds its own scratch space. The containers get half a CPU anyway.
        session_options: {
          intraOpNumThreads: 1,
          interOpNumThreads: 1,
          enableCpuMemArena: false,
          enableMemPattern: false,
        },
      });
      return pipe as unknown as Extractor;
    })();
  }
  return extractorPromise;
}

export async function embedBatch(texts: string[]): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const extractor = await loadExtractor();
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
    const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE).map(toEmbeddingInput);
    const result = await extractor(batch, { pooling: 'mean', normalize: true });
    const dim = result.dims[1] ?? 0;
    for (let j = 0; j < batch.length; j++) {
      out.push(result.data.slice(j * dim, (j + 1) * dim));
    }
  }
  return out;
}
