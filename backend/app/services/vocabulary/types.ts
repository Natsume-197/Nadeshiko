/** Compact numeric vocabulary states stored in Postgres `smallint` / `smallint[]`. */
export const VOCAB_STATE = {
  KNOWN: 1,
  LEARNING: 2,
  UNKNOWN: 3,
  IGNORED: 4,
  /** On an Anki/Learn card the reader has not reviewed yet. Counts as unknown in i+N. */
  NEW: 5,
  /** Reviewed SRS card with an interval under the mature threshold (21 days). Counts as unknown in i+N. */
  YOUNG: 6,
  /** Suspended SRS card. Counts as unknown in i+N (only Mature + Mastered count as known). */
  SUSPENDED: 7,
  /** Explicitly mastered / "never forget" word from an external SRS import. Counts as known in i+N. */
  MASTERED: 8,
} as const;

export type VocabStateCode = (typeof VOCAB_STATE)[keyof typeof VOCAB_STATE];
export type VocabStateName = 'known' | 'learning' | 'unknown' | 'ignored' | 'new' | 'young' | 'suspended' | 'mastered';

/** The unified display state shared by My Vocabulary, Learn, search, media, and dictionary badges. */
export type UnifiedVocabState =
  'mature' | 'mastered' | 'young' | 'learning' | 'new' | 'suspended' | 'ignored' | 'unknown' | 'covered';

export const VOCAB_STATE_TO_NAME: Readonly<Record<VocabStateCode, VocabStateName>> = {
  [VOCAB_STATE.KNOWN]: 'known',
  [VOCAB_STATE.LEARNING]: 'learning',
  [VOCAB_STATE.UNKNOWN]: 'unknown',
  [VOCAB_STATE.IGNORED]: 'ignored',
  [VOCAB_STATE.NEW]: 'new',
  [VOCAB_STATE.YOUNG]: 'young',
  [VOCAB_STATE.SUSPENDED]: 'suspended',
  [VOCAB_STATE.MASTERED]: 'mastered',
};

export const NAME_TO_VOCAB_STATE: Readonly<Record<VocabStateName, VocabStateCode>> = {
  known: VOCAB_STATE.KNOWN,
  learning: VOCAB_STATE.LEARNING,
  unknown: VOCAB_STATE.UNKNOWN,
  ignored: VOCAB_STATE.IGNORED,
  new: VOCAB_STATE.NEW,
  young: VOCAB_STATE.YOUNG,
  suspended: VOCAB_STATE.SUSPENDED,
  mastered: VOCAB_STATE.MASTERED,
};

export type VocabSourceName =
  'manual' | 'word_set' | 'frequency' | 'nadeshiko' | 'anki' | 'jiten' | 'jpdb' | 'wanikani' | 'text' | 'export';

/** Sources whose `KNOWN` observations represent SRS maturity (`mature`) rather than manual/list mastery (`mastered`). */
export const SRS_VOCAB_SOURCES: ReadonlySet<VocabSourceName> = new Set([
  'nadeshiko',
  'anki',
  'jiten',
  'jpdb',
  'wanikani',
]);

/** Maps a stored `(state, source)` pair to its unified display state. */
export function unifiedStateOf(state: VocabStateCode, source: VocabSourceName): Exclude<UnifiedVocabState, 'covered'> {
  switch (state) {
    case VOCAB_STATE.MASTERED:
      return 'mastered';
    case VOCAB_STATE.KNOWN:
      return SRS_VOCAB_SOURCES.has(source) ? 'mature' : 'mastered';
    case VOCAB_STATE.YOUNG:
      return 'young';
    case VOCAB_STATE.LEARNING:
      return 'learning';
    case VOCAB_STATE.NEW:
      return 'new';
    case VOCAB_STATE.SUSPENDED:
      return 'suspended';
    case VOCAB_STATE.IGNORED:
      return 'ignored';
    default:
      return 'unknown';
  }
}

/** Whether a stored state counts as known for comprehension / coverage (`mature` or `mastered`). */
export const isKnownState = (state: VocabStateCode): boolean =>
  state === VOCAB_STATE.KNOWN || state === VOCAB_STATE.MASTERED;

/** Whether a stored state is of a word that the reader studies and does not know yet (`young` or `learning`). */
export const isBegunState = (state: VocabStateCode): boolean =>
  state === VOCAB_STATE.YOUNG || state === VOCAB_STATE.LEARNING;

export type WordSetStateCode = typeof VOCAB_STATE.KNOWN | typeof VOCAB_STATE.IGNORED;

export interface PackedSourceEntries {
  source: Exclude<VocabSourceName, 'manual' | 'word_set' | 'frequency'>;
  wordIds: readonly number[];
  states: readonly VocabStateCode[];
  /** Unix epoch milliseconds per word (0 when unknown). */
  observedAt: readonly number[];
  /** Optional per-word Anki lapse counts (0 when unknown). */
  lapses?: readonly number[];
  /** Optional per-word Anki `leech` tag flag (true when tagged `leech` in Anki). */
  isLeech?: readonly boolean[];
  /** Optional per-word total Anki card count across the note's cards. */
  cardCount?: readonly number[];
  /** Optional per-word suspended Anki card count (`queue === -1`). */
  suspendedCount?: readonly number[];
  /** Optional per-word representative Anki note ID (0 when unknown). */
  noteIds?: readonly number[];
}

export interface ManualMarkEntry {
  wordId: number;
  state: VocabStateCode;
  updatedAtMs: number;
}

export interface SubscribedWordSetInput {
  setId: number;
  slug: string;
  name?: string;
  state: WordSetStateCode;
  wordIds: readonly number[];
}

export interface WordSourceContributor {
  source: VocabSourceName;
  state: UnifiedVocabState | VocabStateName;
  label?: string;
  wordSetSlug?: string;
}

export interface MergedVocabularyProfile {
  /** Distinct sorted JMdict word ids confirmed known (`mature` + `mastered`). */
  knownIds: number[];
  /** Distinct sorted JMdict word ids explicitly ignored (excluded from sentence counts). */
  ignoredIds: number[];
  /** Distinct sorted ids of words with no state of their own that the reader knows through their base (お約束
   * through 約束). Searches count them as known; counts and lists do not. */
  coveredIds: number[];
  /** Distinct words currently in `mature` state (known via SRS). */
  matureCount: number;
  /** Distinct words currently in `mastered` state (manual marks, word sets, frequency, lists, never-forget). */
  masteredCount: number;
  /** Distinct words in `young` state (reviewed SRS card < 21d interval). */
  youngCount: number;
  /** Distinct words currently in `learning` state (counted as unknown in i+N). */
  learningCount: number;
  /** Distinct words in `new` state (on an unreviewed card); unknown for i+N. */
  newCount: number;
  /** Distinct words in `suspended` state (paused SRS card); unknown for i+N. */
  suspendedCount: number;
  /** Total known words (`matureCount + masteredCount`). */
  knownCount: number;
  ignoredCount: number;
}

export interface ResolvedWordExplanation {
  wordId: number;
  state: VocabStateName;
  source: VocabSourceName;
  observedAtMs?: number;
  wordSetSlug?: string;
}

import type { PackedWordIdSet } from '@app/services/search/segmentDocument/comprehensionFilter';

export interface CachedUserVocabulary {
  userId: number;
  revision: number;
  knownIds: readonly number[];
  ignoredIds: readonly number[];
  /** Words known through their base (`MergedVocabularyProfile.coveredIds`); in `knownSet` and `packedKnown`. */
  coveredIds: readonly number[];
  /** Known and covered words: what i+N counts as known. */
  knownSet: ReadonlySet<number>;
  ignoredSet: ReadonlySet<number>;
  /** `knownSet` and `ignoredIds` pre-encoded as O(1) bitsets, reused across every ES query for this `(userId, revision)`. */
  packedKnown: PackedWordIdSet;
  packedIgnored: PackedWordIdSet;
}
