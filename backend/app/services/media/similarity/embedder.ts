import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export const EMBEDDING_MODEL = 'Xenova/multilingual-e5-small';
const BATCH_SIZE = 16;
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

function computeOnnxThreads(): number {
  const cpus = Math.max(1, os.cpus().length);
  return Math.max(1, Math.min(cpus - 2, 4));
}

async function loadExtractor(): Promise<Extractor> {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { env, pipeline } = await import('@huggingface/transformers');
      env.cacheDir = path.join(os.tmpdir(), 'nadeshiko-hf-models');
      const pipe = await pipeline('feature-extraction', EMBEDDING_MODEL, {
        dtype: 'q8',
        session_options: {
          intraOpNumThreads: computeOnnxThreads(),
          interOpNumThreads: 1,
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
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE).map(toEmbeddingInput);
    const result = await extractor(batch, { pooling: 'mean', normalize: true });
    const dim = result.dims[1] ?? 0;
    for (let j = 0; j < batch.length; j++) {
      out.push(result.data.slice(j * dim, (j + 1) * dim));
    }
  }
  return out;
}
