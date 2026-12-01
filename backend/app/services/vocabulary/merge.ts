/**
 * Pure vocabulary merge engine (task 56).
 *
 * Precedence for any JMdict `wordId`:
 * 1. Manual mark (`UserVocabularyMark`): always wins; re-importing never overwrites it.
 * 2. Most recent observation among imported/synced sources (`anki`, `jiten`, `export`, `text`, ...):
 *    a fresher Anki lapse (`learning`) beats an older Jiten `known`.
 * 3. Subscribed Word Sets (`UserWordSet`): `known` beats `ignored` when multiple sets contain the word.
 * 4. Frequency bootstrap (`rank <= R` -> `known`).
 * 5. Unconfirmed (absent -> counts as unknown).
 */

import {
  VOCAB_STATE,
  VOCAB_STATE_TO_NAME,
  type ManualMarkEntry,
  type MergedVocabularyProfile,
  type PackedSourceEntries,
  type ResolvedWordExplanation,
  type SubscribedWordSetInput,
  type VocabSourceName,
  type VocabStateCode,
} from './types';

export interface MergeVocabularyInput {
  marks: readonly ManualMarkEntry[];
  sources: readonly PackedSourceEntries[];
  wordSets: readonly SubscribedWordSetInput[];
  /** Distinct JMdict word ids covered by `User.frequency_bootstrap_rank` (empty when unset). */
  bootstrapWordIds: readonly number[];
}

interface EffectiveEntry {
  state: VocabStateCode;
  source: VocabSourceName;
  observedAtMs: number;
  wordSetSlug?: string;
  priority: 1 | 2 | 3 | 4;
}

/**
 * Computes the effective per-word map obeying the 5-level merge rule.
 * Used both to produce the packed `UserVocabulary` snapshot and to explain any word's state in `/user/vocabulary`.
 */
export function resolveEffectiveVocabulary(input: MergeVocabularyInput): Map<number, EffectiveEntry> {
  const effective = new Map<number, EffectiveEntry>();

  // Level 4: Frequency bootstrap (lowest explicit priority)
  for (const wordId of input.bootstrapWordIds) {
    effective.set(wordId, {
      state: VOCAB_STATE.KNOWN,
      source: 'frequency',
      observedAtMs: 0,
      priority: 4,
    });
  }

  // Level 3: Subscribed Word Sets (`known` beats `ignored` when overlapping)
  for (const ws of input.wordSets) {
    for (const wordId of ws.wordIds) {
      const prev = effective.get(wordId);
      if (prev && prev.priority < 3) continue;
      if (prev && prev.priority === 3 && prev.state === VOCAB_STATE.KNOWN && ws.state === VOCAB_STATE.IGNORED) {
        continue;
      }
      effective.set(wordId, {
        state: ws.state,
        source: 'word_set',
        observedAtMs: 0,
        wordSetSlug: ws.slug,
        priority: 3,
      });
    }
  }

  // Level 2: Imported/synced sources (most recent observation wins)
  for (const src of input.sources) {
    const len = Math.min(src.wordIds.length, src.states.length);
    for (let i = 0; i < len; i++) {
      const wordId = src.wordIds[i]!;
      const state = src.states[i]!;
      const observedAtMs = src.observedAt[i] ?? 0;
      const prev = effective.get(wordId);
      if (prev && prev.priority < 2) continue;
      if (prev && prev.priority === 2 && prev.observedAtMs > observedAtMs) continue;
      effective.set(wordId, {
        state,
        source: src.source,
        observedAtMs,
        priority: 2,
      });
    }
  }

  // Level 1: Manual marks (always win)
  for (const mark of input.marks) {
    effective.set(mark.wordId, {
      state: mark.state,
      source: 'manual',
      observedAtMs: mark.updatedAtMs,
      priority: 1,
    });
  }

  return effective;
}

/** Merges all sources into the sorted packed arrays stored in `UserVocabulary`. */
export function mergeVocabularyProfile(input: MergeVocabularyInput): MergedVocabularyProfile {
  const effective = resolveEffectiveVocabulary(input);

  const knownIds: number[] = [];
  const ignoredIds: number[] = [];
  let learningCount = 0;

  for (const [wordId, entry] of effective) {
    if (entry.state === VOCAB_STATE.KNOWN) knownIds.push(wordId);
    else if (entry.state === VOCAB_STATE.IGNORED) ignoredIds.push(wordId);
    else if (entry.state === VOCAB_STATE.LEARNING) learningCount++;
  }

  knownIds.sort((a, b) => a - b);
  ignoredIds.sort((a, b) => a - b);

  return {
    knownIds,
    ignoredIds,
    knownCount: knownIds.length,
    learningCount,
    ignoredCount: ignoredIds.length,
  };
}

/** Explains why a single word has its effective state (for tooltips and `/user/vocabulary`). */
export function explainWordState(
  wordId: number,
  effective: ReadonlyMap<number, EffectiveEntry>,
): ResolvedWordExplanation | null {
  const entry = effective.get(wordId);
  if (!entry) return null;
  return {
    wordId,
    state: VOCAB_STATE_TO_NAME[entry.state],
    source: entry.source,
    ...(entry.observedAtMs > 0 ? { observedAtMs: entry.observedAtMs } : {}),
    ...(entry.wordSetSlug ? { wordSetSlug: entry.wordSetSlug } : {}),
  };
}
