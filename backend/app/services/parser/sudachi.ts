import { config } from '@config/config';

/** Client for the Sudachi sidecar (`backend/sudachi/`), the morphological analysis our own parser starts from. */

export type SplitMode = 'A' | 'B' | 'C';

/** One Sudachi morpheme, with character offsets into the text it came from. */
export interface Morpheme {
  /** Surface. */
  s: string;
  b: number;
  e: number;
  /** The six UniDic part-of-speech fields. */
  pos: [string, string, string, string, string, string];
  /** Dictionary form. */
  d: string;
  /** Normalised form (Sudachi's spelling normalisation). */
  n: string;
  /** Reading of the surface, katakana. */
  r: string;
  /** Its A-unit pieces when it has more than one (B and C only). */
  a: Array<{ s: string; b: number; e: number }>;
  /** Set by the combine stages on a piece cut out of a morpheme (see combine/recut.ts); never by the sidecar. */
  synthetic?: true;
}

const BATCH = 500;
const CONCURRENCY = 3;
const TIMEOUT_MS = 30_000;

async function postBatch(url: string, texts: string[], mode: SplitMode): Promise<Morpheme[][]> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texts, mode }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Sudachi sidecar answered ${response.status}: ${await response.text()}`);
  const { sentences } = (await response.json()) as { sentences: Morpheme[][] };
  return sentences;
}

/**
 * Morphemes of each text, in input order. Splits large pages into 500-text batches and runs up to three in parallel
 * against the sidecar's threaded Rust tokenizers so bulk reparses saturate multiple cores without raising RAM.
 */
export async function analyse(texts: string[], mode: SplitMode = 'B'): Promise<Morpheme[][]> {
  const base = config.SUDACHI_URL;
  if (!base) throw new Error('SUDACHI_URL is not set: the Sudachi sidecar is needed to parse');
  if (texts.length === 0) return [];

  const url = `${base.replace(/\/$/, '')}/tokenize`;
  if (texts.length <= BATCH) return postBatch(url, texts, mode);

  const chunks: string[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    chunks.push(texts.slice(i, i + BATCH));
  }

  const results = new Array<Morpheme[][]>(chunks.length);
  let next = 0;
  const workerCount = Math.min(CONCURRENCY, chunks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (next < chunks.length) {
        const index = next++;
        results[index] = await postBatch(url, chunks[index] as string[], mode);
      }
    }),
  );

  const out: Morpheme[][] = [];
  for (const chunk of results) out.push(...chunk);
  return out;
}
