// Port of Nanahoshi's similarity scorer (v8), adapted to Nadeshiko's media catalog
// with a 6th signal: distinctive Japanese script vocabulary TF-IDF cosine.
// Bump WEIGHTS_VERSION (and the derivedData registry version) whenever weights or formula change.

export const WEIGHTS_VERSION = 3;

export const DEFAULT_WEIGHTS = {
  embedding: 0.28,
  tag: 0.18,
  vocab: 0.2,
  genre: 0.14,
  studio: 0.05,
  cooc: 0.1,
  difficulty: 0.05,
} as const;

export type ComponentName = keyof typeof DEFAULT_WEIGHTS;

export type SimilarityReason =
  'similar_content' | 'similar_vocabulary' | 'shared_genres' | 'same_studio' | 'readers_also_liked';

export interface MediaWork {
  id: number;
  category: string;
  genres: Set<string>;
  tags?: Set<string>;
  studio: string | null;
  avgDifficulty: number | null;
  engagedUserIds: Set<number>;
  /** Optional map of dictionary wordId -> count in this title's script. */
  vocabCounts?: ReadonlyMap<number, number>;
}

export interface IdfIndex {
  genre: Map<string, number>;
  tag: Map<string, number>;
  max: number;
  vocab: Map<number, number>;
}

export interface ScoreContext {
  idf: IdfIndex;
  embeddingCos: ((aId: number, bId: number) => number | null) | null;
}

export interface SimilarityResult {
  score: number;
  components: Record<ComponentName, number>;
  reason: SimilarityReason;
}

export interface ScoredCandidate {
  candidateMediaId: number;
  score: number;
  reason: SimilarityReason;
}

// multilingual-e5-small over short catalog texts: unrelated works sit ~0.78,
// genuinely related content tops out ~0.88–0.92. Fixed affine transform over
// that real range keeps scores deterministic and batch-independent.
export function embeddingSimilarity(cos: number): number {
  return clamp01((cos - 0.78) / 0.14);
}

const CATEGORY_MISMATCH_FACTOR = 0.65;
const MIN_CO_USERS = 2;
const DIFFICULTY_SCALE = 2500;
// Drop ubiquitous words present in >75% of titles so only thematic Japanese vocabulary drives similarity.
const MAX_VOCAB_DF_RATIO = 0.75;
export const MIN_SIMILARITY_SCORE = 0.12;
export const TOP_K_SIMILAR = 12;

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

export function normalizeGenre(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeStudio(value?: string | null): string | null {
  const trimmed = value?.trim().toLowerCase();
  return trimmed || null;
}

export function buildIdf(works: readonly MediaWork[]): IdfIndex {
  const n = works.length;
  const genreDf = new Map<string, number>();
  const tagDf = new Map<string, number>();
  const vocabDf = new Map<number, number>();
  let vocabDocs = 0;

  for (const work of works) {
    for (const genre of work.genres) {
      genreDf.set(genre, (genreDf.get(genre) ?? 0) + 1);
    }
    if (work.tags) {
      for (const tag of work.tags) {
        tagDf.set(tag, (tagDf.get(tag) ?? 0) + 1);
      }
    }
    if (work.vocabCounts && work.vocabCounts.size > 0) {
      vocabDocs++;
      for (const wordId of work.vocabCounts.keys()) {
        vocabDf.set(wordId, (vocabDf.get(wordId) ?? 0) + 1);
      }
    }
  }

  const genre = new Map<string, number>();
  for (const [term, count] of genreDf) {
    genre.set(term, Math.log((n + 1) / (count + 1)));
  }

  const tag = new Map<string, number>();
  for (const [term, count] of tagDf) {
    tag.set(term, Math.log((n + 1) / (count + 1)));
  }

  const vocab = new Map<number, number>();
  const maxVocabDf = vocabDocs >= 8 ? Math.floor(vocabDocs * MAX_VOCAB_DF_RATIO) : vocabDocs;
  for (const [wordId, count] of vocabDf) {
    if (count > maxVocabDf) continue;
    vocab.set(wordId, Math.log((vocabDocs + 1) / (count + 1)));
  }

  return {
    genre,
    tag,
    max: Math.log(n + 1) || 1,
    vocab,
  };
}

function idfCosine(a: Set<string>, b: Set<string>, idf: Map<string, number>, maxIdf: number): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  let normA = 0;
  let normB = 0;
  let strongestShared = 0;
  for (const term of a) {
    const termIdf = idf.get(term) ?? 0;
    const weight = termIdf ** 2;
    normA += weight;
    if (b.has(term)) {
      shared += weight;
      strongestShared = Math.max(strongestShared, termIdf);
    }
  }
  for (const term of b) {
    normB += (idf.get(term) ?? 0) ** 2;
  }
  if (normA === 0 || normB === 0) return 0;
  // Scale cosine by how informative the strongest shared genre actually is.
  return (shared / Math.sqrt(normA * normB)) * clamp01(strongestShared / Math.max(maxIdf, Number.EPSILON));
}

function vocabTfIdfCosine(
  a: ReadonlyMap<number, number> | undefined,
  b: ReadonlyMap<number, number> | undefined,
  vocabIdf: Map<number, number>,
): number | null {
  if (!a || !b || a.size === 0 || b.size === 0 || vocabIdf.size === 0) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const [wordId, countA] of a) {
    const idf = vocabIdf.get(wordId);
    if (!idf || countA <= 0) continue;
    const wA = (1 + Math.log(countA)) * idf;
    normA += wA * wA;
    const countB = b.get(wordId);
    if (countB && countB > 0) {
      const wB = (1 + Math.log(countB)) * idf;
      dot += wA * wB;
    }
  }
  for (const [wordId, countB] of b) {
    const idf = vocabIdf.get(wordId);
    if (!idf || countB <= 0) continue;
    const wB = (1 + Math.log(countB)) * idf;
    normB += wB * wB;
  }
  if (normA === 0 || normB === 0) return null;
  return clamp01(dot / Math.sqrt(normA * normB));
}

function jaccard(a: Set<number>, b: Set<number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const id of a) {
    if (b.has(id)) shared++;
  }
  if (shared < MIN_CO_USERS) return 0;
  return shared / (a.size + b.size - shared);
}

function difficultyProximity(a: number | null, b: number | null): number | null {
  if (a == null || b == null) return null;
  const diff = Math.abs(a - b);
  return clamp01(Math.exp(-((diff / DIFFICULTY_SCALE) ** 2)));
}

const REASON_BY_COMPONENT: Record<Exclude<ComponentName, 'difficulty'>, SimilarityReason> = {
  embedding: 'similar_content',
  tag: 'shared_genres',
  vocab: 'similar_vocabulary',
  genre: 'shared_genres',
  studio: 'same_studio',
  cooc: 'readers_also_liked',
};

export function similarity(a: MediaWork, b: MediaWork, ctx: ScoreContext): SimilarityResult {
  const cos = ctx.embeddingCos?.(a.id, b.id) ?? null;
  const hasTags = Boolean(a.tags?.size && b.tags?.size);
  const tagSim = hasTags && a.tags && b.tags ? idfCosine(a.tags, b.tags, ctx.idf.tag, ctx.idf.max) : null;
  const vocabSim = vocabTfIdfCosine(a.vocabCounts, b.vocabCounts, ctx.idf.vocab);
  const diffSim = difficultyProximity(a.avgDifficulty, b.avgDifficulty);

  const components: Record<ComponentName, number> = {
    embedding: cos === null ? 0 : embeddingSimilarity(cos),
    tag: tagSim ?? 0,
    vocab: vocabSim ?? 0,
    genre: idfCosine(a.genres, b.genres, ctx.idf.genre, ctx.idf.max),
    studio: a.studio && b.studio && a.studio === b.studio ? 1 : 0,
    cooc: jaccard(a.engagedUserIds, b.engagedUserIds),
    difficulty: diffSim ?? 0,
  };

  let weightSum = 0;
  let raw = 0;
  let bestReasonComponent: Exclude<ComponentName, 'difficulty'> = 'genre';
  let bestReasonWeighted = -1;

  for (const name of Object.keys(DEFAULT_WEIGHTS) as ComponentName[]) {
    if (name === 'embedding' && cos === null) continue;
    if (name === 'tag' && tagSim === null) continue;
    if (name === 'vocab' && vocabSim === null) continue;
    if (name === 'difficulty' && diffSim === null) continue;
    const weight = DEFAULT_WEIGHTS[name];
    weightSum += weight;
    const weighted = weight * components[name];
    raw += weighted;
    if (name !== 'difficulty' && weighted > bestReasonWeighted) {
      bestReasonWeighted = weighted;
      bestReasonComponent = name;
    }
  }

  const categoryFactor = a.category !== b.category ? CATEGORY_MISMATCH_FACTOR : 1;
  const score = weightSum > 0 ? clamp01((raw / weightSum) * categoryFactor) : 0;

  return {
    score,
    components,
    reason: REASON_BY_COMPONENT[bestReasonComponent],
  };
}

export function cosineDot(a: Float32Array | readonly number[], b: Float32Array | readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
}

export function rankSimilarWorks(
  works: readonly MediaWork[],
  ctx: ScoreContext,
  options: { topK?: number; minScore?: number } = {},
): Map<number, ScoredCandidate[]> {
  const topK = options.topK ?? TOP_K_SIMILAR;
  const minScore = options.minScore ?? MIN_SIMILARITY_SCORE;
  const result = new Map<number, ScoredCandidate[]>();

  for (const seed of works) {
    const candidates: ScoredCandidate[] = [];
    for (const cand of works) {
      if (cand.id === seed.id) continue;
      const scored = similarity(seed, cand, ctx);
      if (scored.score < minScore) continue;
      candidates.push({
        candidateMediaId: cand.id,
        score: scored.score,
        reason: scored.reason,
      });
    }
    candidates.sort((a, b) => b.score - a.score || a.candidateMediaId - b.candidateMediaId);
    result.set(seed.id, candidates.slice(0, topK));
  }

  return result;
}
