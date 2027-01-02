import { describe, expect, it } from 'vitest';
import {
  explainWordState,
  mergeVocabularyProfile,
  resolveEffectiveVocabulary,
  resolveEffectiveVocabularyDetailed,
} from '@app/services/vocabulary/merge';
import { type ManualMarkEntry, VOCAB_STATE } from '@app/services/vocabulary/types';

const links = (...pairs: Array<[number, number]>) => pairs.map(([derivedId, category]) => ({ derivedId, category }));

describe('vocabulary merge rule', () => {
  it('treats `new` as unknown for i+N and as the weakest observation', () => {
    const result = mergeVocabularyProfile({
      marks: [
        // A provisional `new` mark from mining, older than the Anki sync that saw the card studied: Anki wins.
        { wordId: 4, state: VOCAB_STATE.NEW, updatedAtMs: 10 },
        // A `new` mark newer than any observation stands.
        { wordId: 6, state: VOCAB_STATE.NEW, updatedAtMs: 50 },
      ],
      sources: [
        {
          source: 'jiten',
          wordIds: [1, 2, 6],
          states: [VOCAB_STATE.KNOWN, VOCAB_STATE.LEARNING, VOCAB_STATE.KNOWN],
          observedAt: [1, 1, 1],
        },
        {
          source: 'anki',
          // 1 and 2 are on fresh Anki cards: a later `new` must not downgrade what Jiten said. 3 is only `new`.
          wordIds: [1, 2, 3, 4],
          states: [VOCAB_STATE.NEW, VOCAB_STATE.NEW, VOCAB_STATE.NEW, VOCAB_STATE.LEARNING],
          observedAt: [20, 20, 20, 20],
        },
      ],
      wordSets: [],
      // Frequency bootstrap `known` is not downgraded by a fresh card either.
      bootstrapWordIds: [5],
    });
    expect(result.knownIds).toEqual([1, 5]);
    expect(result.learningCount).toBe(2); // 2 (Jiten) and 4 (Anki beats the older mark)
    expect(result.newCount).toBe(2); // 3 and 6
    expect(result.knownIds).not.toContain(3);

    const later = resolveEffectiveVocabulary({
      marks: [],
      sources: [
        { source: 'anki', wordIds: [7], states: [VOCAB_STATE.LEARNING], observedAt: [1] },
        { source: 'jiten', wordIds: [7], states: [VOCAB_STATE.NEW], observedAt: [99] },
      ],
      wordSets: [],
      bootstrapWordIds: [],
    });
    expect(later.get(7)?.state).toBe(VOCAB_STATE.LEARNING);
  });

  it('counts a derived word with no state of its own as known through its base', () => {
    const result = mergeVocabularyProfile({
      marks: [{ wordId: 30, state: VOCAB_STATE.UNKNOWN, updatedAtMs: 10 }],
      sources: [
        {
          source: 'anki',
          wordIds: [1, 2, 3, 21],
          states: [VOCAB_STATE.KNOWN, VOCAB_STATE.KNOWN, VOCAB_STATE.LEARNING, VOCAB_STATE.LEARNING],
          observedAt: [5, 5, 5, 5],
        },
      ],
      wordSets: [],
      bootstrapWordIds: [],
      // 1 → 10, 11 (no state) and 21 (an Anki card in learning); 2 → 1 (known itself) and 30 (marked unknown);
      // 3 is in learning, so 13 is not covered.
      derivations: new Map([
        [1, links([10, 20], [11, 20], [21, 20], [40, 10])],
        [2, links([1, 20], [30, 20])],
        [3, links([13, 20])],
      ]),
      // Category 10 (verb stem nouns) is off: 40 stays unknown.
      derivationCategories: new Set([20]),
    });

    expect(result.knownIds).toEqual([1, 2]);
    expect(result.coveredIds).toEqual([10, 11]);
    expect(result.knownCount).toBe(2);
  });

  it.each([
    ['わたし', 'わたくし', 1_311_110, 2_842_390],
    ['なに', 'なん', 1_577_100, 2_846_738],
  ])('has %s as known for whoever knew it as %s, unless they say otherwise', (_now, _before, now, before) => {
    const knows = (...marks: ManualMarkEntry[]) =>
      mergeVocabularyProfile({
        marks: [{ wordId: before, state: VOCAB_STATE.KNOWN, updatedAtMs: 10 }, ...marks],
        sources: [],
        wordSets: [],
        bootstrapWordIds: [],
      }).coveredIds;

    expect(knows()).toEqual([now]);
    expect(knows({ wordId: now, state: VOCAB_STATE.UNKNOWN, updatedAtMs: 20 })).toEqual([]);
  });

  it('a word marked as not known is known by no source, word set or bootstrap', () => {
    const result = mergeVocabularyProfile({
      marks: [{ wordId: 100, state: VOCAB_STATE.UNKNOWN, updatedAtMs: 10 }],
      sources: [
        {
          source: 'anki',
          wordIds: [100, 200],
          states: [VOCAB_STATE.KNOWN, VOCAB_STATE.KNOWN],
          observedAt: [999_999, 999_999],
        },
      ],
      wordSets: [{ setId: 1, slug: 'jlpt-n5', state: VOCAB_STATE.KNOWN, wordIds: [100, 300] }],
      bootstrapWordIds: [100, 400],
    });

    expect(result.knownIds).toEqual([200, 300, 400]);
    expect(result.ignoredIds).toEqual([]);
    expect(result.learningCount).toBe(1);
  });

  it('a word the reader says they do not know is only known by the reviews made here after that', () => {
    const { KNOWN, LEARNING, UNKNOWN, IGNORED, NEW } = VOCAB_STATE;
    const effective = resolveEffectiveVocabulary({
      marks: Array.from({ length: 10 }, (_, i) => ({ wordId: i + 1, state: UNKNOWN, updatedAtMs: 100 })),
      sources: [
        // The site tells no dates of an import but its own, which is after the mark.
        { source: 'anki', wordIds: [1, 2, 3], states: [KNOWN, LEARNING, NEW], observedAt: [900, 900, 900] },
        { source: 'jpdb', wordIds: [4, 5], states: [KNOWN, IGNORED], observedAt: [900, 900] },
        { source: 'text', wordIds: [6], states: [KNOWN], observedAt: [900] },
        { source: 'nadeshiko', wordIds: [1, 7, 8], states: [LEARNING, KNOWN, KNOWN], observedAt: [50, 200, 200] },
      ],
      wordSets: [
        { setId: 1, slug: 'jlpt-n5', state: KNOWN, wordIds: [8, 9] },
        { setId: 2, slug: 'onomatopoeia', state: IGNORED, wordIds: [9] },
      ],
      bootstrapWordIds: [10],
    });

    expect(Array.from({ length: 10 }, (_, i) => explainWordState(i + 1, effective)?.state)).toEqual([
      'learning', // A card that is known in their Anki is still being studied there.
      'learning',
      'new',
      'learning',
      'unknown',
      'unknown',
      'known', // Our own cards count the mark in, so this one was reviewed after it.
      'known',
      'unknown',
      'unknown',
    ]);
  });

  it('a mark that only says the word is being learned gives way to how its card here goes', () => {
    const { KNOWN, LEARNING } = VOCAB_STATE;
    const effective = resolveEffectiveVocabulary({
      marks: [1, 2, 3].map((wordId) => ({ wordId, state: LEARNING, updatedAtMs: 100 })),
      sources: [
        { source: 'nadeshiko', wordIds: [1, 2], states: [KNOWN, KNOWN], observedAt: [200, 50] },
        { source: 'anki', wordIds: [3], states: [KNOWN], observedAt: [200] },
      ],
      wordSets: [],
      bootstrapWordIds: [],
    });

    expect([1, 2, 3].map((id) => effective.get(id)?.state)).toEqual([KNOWN, LEARNING, LEARNING]);
  });

  it('most recent source observation wins: a fresher Anki lapse beats an older Jiten known', () => {
    const input = {
      marks: [],
      sources: [
        {
          source: 'jiten' as const,
          wordIds: [100, 200],
          states: [VOCAB_STATE.KNOWN, VOCAB_STATE.KNOWN],
          observedAt: [1_000, 2_000],
        },
        {
          source: 'anki' as const,
          wordIds: [100, 200],
          states: [VOCAB_STATE.LEARNING, VOCAB_STATE.LEARNING],
          observedAt: [5_000, 1_500],
        },
      ],
      wordSets: [],
      bootstrapWordIds: [],
    };

    const effective = resolveEffectiveVocabulary(input);
    const merged = mergeVocabularyProfile(input);

    // 100: Anki (5000) > Jiten (1000) -> learning (not in knownIds)
    expect(explainWordState(100, effective)).toEqual({
      wordId: 100,
      state: 'learning',
      source: 'anki',
      observedAtMs: 5_000,
    });
    // 200: Jiten (2000) > Anki (1500) -> known
    expect(explainWordState(200, effective)).toEqual({
      wordId: 200,
      state: 'known',
      source: 'jiten',
      observedAtMs: 2_000,
    });
    expect(merged.knownIds).toEqual([200]);
    expect(merged.learningCount).toBe(1);
  });

  it('individual sources beat Word Sets, and overlapping Word Sets prefer known over ignored', () => {
    const input = {
      marks: [],
      sources: [
        {
          source: 'anki' as const,
          wordIds: [10],
          states: [VOCAB_STATE.LEARNING],
          observedAt: [100],
        },
      ],
      wordSets: [
        { setId: 1, slug: 'onomatopoeia', state: VOCAB_STATE.IGNORED, wordIds: [10, 20, 30] },
        { setId: 2, slug: 'jlpt-n5', state: VOCAB_STATE.KNOWN, wordIds: [10, 20] },
      ],
      bootstrapWordIds: [30, 40],
    };

    const effective = resolveEffectiveVocabulary(input);
    const merged = mergeVocabularyProfile(input);

    // 10: Anki learning beats both Word Sets
    expect(explainWordState(10, effective)?.state).toBe('learning');
    // 20: jlpt-n5 (known) beats onomatopoeia (ignored)
    expect(explainWordState(20, effective)).toEqual({
      wordId: 20,
      state: 'known',
      source: 'word_set',
      wordSetSlug: 'jlpt-n5',
    });
    // 30: onomatopoeia (ignored) beats frequency bootstrap
    expect(explainWordState(30, effective)).toEqual({
      wordId: 30,
      state: 'ignored',
      source: 'word_set',
      wordSetSlug: 'onomatopoeia',
    });
    // 40: frequency bootstrap fills remaining gap
    expect(explainWordState(40, effective)).toEqual({
      wordId: 40,
      state: 'known',
      source: 'frequency',
    });

    expect(merged.knownIds).toEqual([20, 40]);
    expect(merged.ignoredIds).toEqual([30]);
    expect(merged.learningCount).toBe(1);
  });

  it('unsubscribing from a Word Set leaves individual marks and Anki intact', () => {
    const withSet = mergeVocabularyProfile({
      marks: [{ wordId: 1, state: VOCAB_STATE.KNOWN, updatedAtMs: 1 }],
      sources: [{ source: 'anki', wordIds: [2], states: [VOCAB_STATE.KNOWN], observedAt: [1] }],
      wordSets: [{ setId: 1, slug: 'kaishi-1500', state: VOCAB_STATE.KNOWN, wordIds: [1, 2, 3, 4] }],
      bootstrapWordIds: [],
    });
    const withoutSet = mergeVocabularyProfile({
      marks: [{ wordId: 1, state: VOCAB_STATE.KNOWN, updatedAtMs: 1 }],
      sources: [{ source: 'anki', wordIds: [2], states: [VOCAB_STATE.KNOWN], observedAt: [1] }],
      wordSets: [],
      bootstrapWordIds: [],
    });

    expect(withSet.knownIds).toEqual([1, 2, 3, 4]);
    expect(withoutSet.knownIds).toEqual([1, 2]);
  });

  it('collects all contributing sources with the winning source first', () => {
    const detailed = resolveEffectiveVocabularyDetailed({
      marks: [{ wordId: 100, state: VOCAB_STATE.KNOWN, updatedAtMs: 1000 }],
      sources: [
        {
          source: 'anki',
          wordIds: [100, 200],
          states: [VOCAB_STATE.LEARNING, VOCAB_STATE.KNOWN],
          observedAt: [500, 500],
          lapses: [6, 1],
        },
      ],
      wordSets: [
        { setId: 1, slug: 'jlpt-n5', name: 'JLPT N5', state: VOCAB_STATE.KNOWN, wordIds: [100, 200] },
        { setId: 2, slug: 'expressions', name: 'Expressions', state: VOCAB_STATE.KNOWN, wordIds: [100] },
      ],
      bootstrapWordIds: [100],
    });

    const w100 = detailed.get(100);
    expect(w100?.source).toBe('manual');
    expect(w100?.lapses).toBe(6);
    expect(w100?.contributors.map((c) => c.label ?? c.source)).toEqual([
      'manual',
      'anki',
      'JLPT N5',
      'Expressions',
      'frequency',
    ]);

    const w200 = detailed.get(200);
    expect(w200?.source).toBe('anki');
    expect(w200?.contributors.map((c) => c.label ?? c.source)).toEqual(['anki', 'JLPT N5']);
  });

  it('splits mature and mastered counts, tracks young and suspended, and excludes suspended from knownIds', () => {
    const result = mergeVocabularyProfile({
      marks: [
        { wordId: 10, state: VOCAB_STATE.KNOWN, updatedAtMs: 100 },
        { wordId: 50, state: VOCAB_STATE.IGNORED, updatedAtMs: 100 },
      ],
      sources: [
        {
          source: 'nadeshiko',
          wordIds: [20, 30, 40, 60, 70],
          states: [VOCAB_STATE.KNOWN, VOCAB_STATE.YOUNG, VOCAB_STATE.LEARNING, VOCAB_STATE.NEW, VOCAB_STATE.SUSPENDED],
          observedAt: [10, 10, 10, 10, 10],
        },
        {
          source: 'jiten',
          wordIds: [80],
          states: [VOCAB_STATE.MASTERED],
          observedAt: [10],
        },
      ],
      wordSets: [{ setId: 1, slug: 'jlpt-n5', state: VOCAB_STATE.KNOWN, wordIds: [90] }],
      bootstrapWordIds: [],
    });

    expect(result.knownIds).toEqual([10, 20, 80, 90]);
    expect(result.knownCount).toBe(4);
    expect(result.matureCount).toBe(1);
    expect(result.masteredCount).toBe(3);
    expect(result.youngCount).toBe(1);
    expect(result.learningCount).toBe(1);
    expect(result.newCount).toBe(1);
    expect(result.suspendedCount).toBe(1);
    expect(result.ignoredCount).toBe(1);
    expect(result.knownIds).not.toContain(70);
  });
});
