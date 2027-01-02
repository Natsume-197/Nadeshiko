/**
 * Pure vocabulary merge engine (task 56).
 *
 * Precedence for any JMdict `wordId`:
 * 1. Manual mark (`UserVocabularyMark`): "I know it", "Ignore it" and "I don't know it" always win; re-importing never
 *    overwrites them. After the last one a word is only known by its reviews here (`deniedWords`).
 * 2. Most recent observation among imported/synced sources (`anki`, `jiten`, `export`, `text`, ...):
 *    a fresher Anki lapse (`learning`) beats an older Jiten `known`.
 * 3. Subscribed Word Sets (`UserWordSet`): `known` beats `ignored` when multiple sets contain the word.
 * 4. Frequency bootstrap (`rank <= R` -> `known`).
 * 5. Unconfirmed (absent -> counts as unknown).
 */

import {
  isKnownState,
  unifiedStateOf,
  VOCAB_STATE,
  VOCAB_STATE_TO_NAME,
  type ManualMarkEntry,
  type MergedVocabularyProfile,
  type PackedSourceEntries,
  type ResolvedWordExplanation,
  type SubscribedWordSetInput,
  type VocabSourceName,
  type VocabStateCode,
  type WordSourceContributor,
} from './types';

export interface DetailedEffectiveEntry extends EffectiveEntry {
  wordSetName?: string;
  lapses: number;
  isLeech: boolean;
  cardCount: number;
  suspendedCount: number;
  ankiNoteId: number | null;
  contributors: WordSourceContributor[];
}

export interface MergeVocabularyInput {
  marks: readonly ManualMarkEntry[];
  sources: readonly PackedSourceEntries[];
  wordSets: readonly SubscribedWordSetInput[];
  /** Distinct JMdict word ids covered by `User.frequency_bootstrap_rank` (empty when unset). */
  bootstrapWordIds: readonly number[];
  /** Base word id → words derived from it (`dict.word_derivation`); omitted, no word is covered. */
  derivations?: ReadonlyMap<number, ReadonlyArray<{ derivedId: number; category: number }>>;
  /** Rule categories the reader has on; omitted, every link counts. */
  derivationCategories?: ReadonlySet<number>;
}

export interface EffectiveEntry {
  state: VocabStateCode;
  source: VocabSourceName;
  observedAtMs: number;
  wordSetSlug?: string;
  priority: 1 | 2 | 3 | 4;
}

/**
 * Whether a source observation replaces the entry already chosen for a word (levels 2-4).
 *
 * `new` (an unreviewed Anki card) is the weakest observation: it never replaces a studied state from another
 * source (`known`/`learning`/`ignored`), whatever its date, nor a `known` from a word set or the frequency
 * bootstrap. Any studied observation replaces a `new` one. Otherwise the most recent observation wins.
 */
function newObservationWins(prev: EffectiveEntry, state: VocabStateCode, observedAtMs: number): boolean {
  if (prev.priority > 2) {
    return !((state === VOCAB_STATE.NEW || state === VOCAB_STATE.SUSPENDED) && isKnownState(prev.state));
  }
  const prevIsWeak = prev.state === VOCAB_STATE.NEW || prev.state === VOCAB_STATE.SUSPENDED;
  const nextIsWeak = state === VOCAB_STATE.NEW || state === VOCAB_STATE.SUSPENDED;
  if (nextIsWeak && !prevIsWeak && prev.state !== VOCAB_STATE.UNKNOWN) return false;
  if (prevIsWeak && !nextIsWeak) return true;
  return prev.observedAtMs <= observedAtMs;
}

/** Apps where a word has a card. */
export const HAS_CARDS: ReadonlySet<VocabSourceName> = new Set(['anki', 'jiten', 'jpdb', 'wanikani']);

/** The words the reader said they do not know. Not the ones that our own cards have as known: those take the mark into
 * account (`syncStudyVocabulary`), so the word was reviewed after it. */
function deniedWords({ marks, sources }: MergeVocabularyInput): Set<number> {
  const denied = new Set(marks.flatMap((mark) => (mark.state === VOCAB_STATE.UNKNOWN ? mark.wordId : [])));
  const own = denied.size > 0 ? sources.find(({ source }) => source === 'nadeshiko') : undefined;
  own?.wordIds.forEach((wordId, i) => {
    if (isKnownState(own.states[i]!)) denied.delete(wordId);
  });
  return denied;
}

/** What a source still says of one of those words, if anything: that they study it, in an app that has it as known. */
function deniedState(source: VocabSourceName, state: VocabStateCode): VocabStateCode | null {
  if (!isKnownState(state) && state !== VOCAB_STATE.IGNORED) return state;
  return isKnownState(state) && HAS_CARDS.has(source) ? VOCAB_STATE.LEARNING : null;
}

/** Whether a source says better than the mark how a word goes: a mark that says it is being studied yields to what came
 * after it, from anywhere if mining set it, or from the cards here. */
function yieldsTo(mark: ManualMarkEntry, prev: EffectiveEntry): boolean {
  if (mark.state === VOCAB_STATE.UNKNOWN) return true;
  if (prev.priority !== 2 || prev.observedAtMs < mark.updatedAtMs) return false;
  if (mark.state === VOCAB_STATE.NEW) return prev.state !== VOCAB_STATE.NEW && prev.state !== VOCAB_STATE.UNKNOWN;
  return mark.state === VOCAB_STATE.LEARNING && prev.source === 'nadeshiko';
}

/**
 * Computes the effective per-word map obeying the 5-level merge rule.
 * Used both to produce the packed `UserVocabulary` snapshot and to explain any word's state in `/user/vocabulary`.
 */
export function resolveEffectiveVocabulary(input: MergeVocabularyInput): Map<number, EffectiveEntry> {
  const effective = new Map<number, EffectiveEntry>();
  const denied = deniedWords(input);

  // Level 4: Frequency bootstrap (lowest explicit priority)
  for (const wordId of input.bootstrapWordIds) {
    if (denied.has(wordId)) continue;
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
      if (denied.has(wordId)) continue;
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
      const state = denied.has(wordId) ? deniedState(src.source, src.states[i]!) : src.states[i]!;
      if (state === null) continue;
      const observedAtMs = src.observedAt[i] ?? 0;
      const prev = effective.get(wordId);
      if (prev && prev.priority < 2) continue;
      if (prev && !newObservationWins(prev, state, observedAtMs)) continue;
      effective.set(wordId, {
        state,
        source: src.source,
        observedAtMs,
        priority: 2,
      });
    }
  }

  // Level 1: Manual marks
  for (const mark of input.marks) {
    const prev = effective.get(mark.wordId);
    if (prev && yieldsTo(mark, prev)) continue;
    effective.set(mark.wordId, {
      state: mark.state,
      source: 'manual',
      observedAtMs: mark.updatedAtMs,
      priority: 1,
    });
  }

  return effective;
}

/**
 * Computes the effective per-word map WITH all contributing sources (winning source first).
 * Used by `/v1/user/vocabulary/words` so the UI can show e.g. `Manual +3`, `Anki +1`, `JLPT N5 +1`.
 */
export function resolveEffectiveVocabularyDetailed(input: MergeVocabularyInput): Map<number, DetailedEffectiveEntry> {
  const base = resolveEffectiveVocabulary(input);
  const detailed = new Map<number, DetailedEffectiveEntry>();
  const wordSetNameBySlug = new Map<string, string>();
  for (const ws of input.wordSets) {
    if (ws.name) wordSetNameBySlug.set(ws.slug, ws.name);
  }

  for (const [wordId, entry] of base) {
    const wordSetName = entry.wordSetSlug ? wordSetNameBySlug.get(entry.wordSetSlug) : undefined;
    const primary: WordSourceContributor = {
      source: entry.source,
      state: unifiedStateOf(entry.state, entry.source),
      ...(wordSetName ? { label: wordSetName } : {}),
      ...(entry.wordSetSlug ? { wordSetSlug: entry.wordSetSlug } : {}),
    };
    detailed.set(wordId, {
      ...entry,
      ...(wordSetName ? { wordSetName } : {}),
      lapses: 0,
      isLeech: false,
      cardCount: 0,
      suspendedCount: 0,
      ankiNoteId: null,
      contributors: [primary],
    });
  }

  const pushContributor = (wordId: number, item: WordSourceContributor) => {
    const entry = detailed.get(wordId);
    if (!entry) return;
    const exists = entry.contributors.some(
      (c) => c.source === item.source && (c.wordSetSlug ?? null) === (item.wordSetSlug ?? null),
    );
    if (!exists) entry.contributors.push(item);
  };

  // Add remaining contributors in priority order (Manual -> Imported Sources -> Word Sets -> Frequency)
  for (const mark of input.marks) {
    pushContributor(mark.wordId, {
      source: 'manual',
      state: unifiedStateOf(mark.state, 'manual'),
    });
  }

  for (const src of input.sources) {
    const len = Math.min(src.wordIds.length, src.states.length);
    for (let i = 0; i < len; i++) {
      const wordId = src.wordIds[i]!;
      pushContributor(wordId, {
        source: src.source,
        state: unifiedStateOf(src.states[i]!, src.source),
      });
      const lapseVal = src.lapses?.[i] ?? 0;
      const leechVal = Boolean(src.isLeech?.[i]);
      const cardCountVal = src.cardCount?.[i] ?? 0;
      const suspendedCountVal = src.suspendedCount?.[i] ?? 0;
      const noteIdVal = src.source === 'anki' ? (src.noteIds?.[i] ?? 0) : 0;
      if (lapseVal > 0 || leechVal || cardCountVal > 0 || suspendedCountVal > 0 || noteIdVal > 0) {
        const entry = detailed.get(wordId);
        if (entry) {
          if (lapseVal > entry.lapses) entry.lapses = lapseVal;
          if (leechVal) entry.isLeech = true;
          if (cardCountVal > 0) entry.cardCount += cardCountVal;
          if (suspendedCountVal > 0) entry.suspendedCount += suspendedCountVal;
          if (noteIdVal > 0) entry.ankiNoteId = noteIdVal;
        }
      }
    }
  }

  for (const ws of input.wordSets) {
    for (const wordId of ws.wordIds) {
      pushContributor(wordId, {
        source: 'word_set',
        state: unifiedStateOf(ws.state, 'word_set'),
        ...(ws.name ? { label: ws.name } : {}),
        wordSetSlug: ws.slug,
      });
    }
  }

  for (const wordId of input.bootstrapWordIds) {
    pushContributor(wordId, {
      source: 'frequency',
      state: 'mastered',
    });
  }

  return detailed;
}

/** Words that the sentences had under another entry until revision 8 of our parser: 私 as わたくし, now わたし, and the 何 of
 * 何してる as なん, now なに. Whoever marked them in a sentence said so of the old entry. */
const READ_BEFORE_AS: ReadonlyArray<readonly [before: number, now: number]> = [
  [2_842_390, 1_311_110],
  [2_846_738, 1_577_100],
];

/** Merges all sources into the sorted packed arrays stored in `UserVocabulary`. */
export function mergeVocabularyProfile(input: MergeVocabularyInput): MergedVocabularyProfile {
  const effective = resolveEffectiveVocabulary(input);

  const knownIds: number[] = [];
  const ignoredIds: number[] = [];
  let matureCount = 0;
  let masteredCount = 0;
  let youngCount = 0;
  let learningCount = 0;
  let newCount = 0;
  let suspendedCount = 0;

  for (const [wordId, entry] of effective) {
    const unified = unifiedStateOf(entry.state, entry.source);
    if (unified === 'mature') {
      knownIds.push(wordId);
      matureCount++;
    } else if (unified === 'mastered') {
      knownIds.push(wordId);
      masteredCount++;
    } else if (unified === 'young') {
      youngCount++;
    } else if (unified === 'learning') {
      learningCount++;
    } else if (unified === 'new') {
      newCount++;
    } else if (unified === 'suspended') {
      suspendedCount++;
    } else if (unified === 'ignored') {
      ignoredIds.push(wordId);
    }
  }

  knownIds.sort((a, b) => a - b);
  ignoredIds.sort((a, b) => a - b);

  // A derived word the reader has no state for is known through its base (お約束 through 約束). Any state of its
  // own wins: an Anki card still in learning, a mark, an ignore.
  const covered = new Set<number>();
  if (input.derivations && input.derivations.size > 0) {
    for (const baseId of knownIds) {
      for (const { derivedId, category } of input.derivations.get(baseId) ?? []) {
        if (input.derivationCategories && !input.derivationCategories.has(category)) continue;
        if (!effective.has(derivedId)) covered.add(derivedId);
      }
    }
  }
  for (const [before, now] of READ_BEFORE_AS) {
    const prev = effective.get(before);
    if (prev && isKnownState(prev.state) && !effective.has(now)) covered.add(now);
  }
  const coveredIds = [...covered].sort((a, b) => a - b);

  return {
    knownIds,
    ignoredIds,
    coveredIds,
    matureCount,
    masteredCount,
    youngCount,
    learningCount,
    newCount,
    suspendedCount,
    knownCount: knownIds.length,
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
