import { describe, expect, it } from 'vitest';
import {
  DERIVATION_CATEGORY,
  type DerivationWord,
  generateDerivationCandidates,
  meaningsAgree,
} from '@app/services/dictionary/derivations';

function word(id: number, forms: Array<[string, boolean]>, pos: string[]): DerivationWord {
  return { id, forms: forms.map(([text, kana]) => ({ text, kana })), pos: new Set(pos) };
}

const WORDS = new Map<number, DerivationWord>(
  [
    word(
      1,
      [
        ['約束', false],
        ['やくそく', true],
      ],
      ['n', 'vs'],
    ),
    word(
      2,
      [
        ['お約束', false],
        ['御約束', false],
        ['おやくそく', true],
      ],
      ['n', 'vs'],
    ),
    word(
      3,
      [
        ['約束通り', false],
        ['約束どおり', false],
        ['やくそくどおり', true],
      ],
      ['adv', 'adj-no'],
    ),
    word(
      4,
      [
        ['見る', false],
        ['みる', true],
      ],
      ['v1', 'vt'],
    ),
    word(
      5,
      [
        ['見れる', false],
        ['みれる', true],
      ],
      ['v1'],
    ),
    word(
      6,
      [
        ['食べる', false],
        ['たべる', true],
      ],
      ['v1', 'vt'],
    ),
    word(
      7,
      [
        ['食べ過ぎる', false],
        ['食べすぎる', false],
        ['たべすぎる', true],
      ],
      ['v1', 'vt'],
    ),
    // Same reading as 6's derived form, other kanji: the reading alone must not link it.
    word(
      8,
      [
        ['他部過ぎる', false],
        ['たべすぎる', true],
      ],
      ['v1'],
    ),
    // A kana-only base reaches only kana-only entries.
    word(9, [['すごい', true]], ['adj-i']),
    word(10, [['すごさ', true]], ['n']),
    word(
      11,
      [
        ['凄さ', false],
        ['すごさ', true],
      ],
      ['n'],
    ),
  ].map((w) => [w.id, w]),
);

describe('word derivations', () => {
  const pairs = generateDerivationCandidates(WORDS);
  const has = (baseId: number, derivedId: number) =>
    pairs.find((pair) => pair.baseId === baseId && pair.derivedId === derivedId)?.category;

  it('links derived entries through grammar rules', () => {
    expect(has(1, 2)).toBe(DERIVATION_CATEGORY.HONORIFIC_PREFIX);
    expect(has(1, 3)).toBe(DERIVATION_CATEGORY.TOORI);
    expect(has(4, 5)).toBe(DERIVATION_CATEGORY.RA_NUKI_POTENTIAL);
    expect(has(6, 7)).toBe(DERIVATION_CATEGORY.SUGIRU);
  });

  it('needs both spellings to agree, and links one way only', () => {
    expect(has(6, 8)).toBeUndefined();
    expect(has(9, 10)).toBe(DERIVATION_CATEGORY.SA_NOMINAL);
    expect(has(9, 11)).toBeUndefined();
    expect(has(2, 1)).toBeUndefined();
  });

  it('keeps a derived word only when its meanings follow from the base', () => {
    const promise = [['promise', 'agreement', 'appointment']];
    // お約束: the polite "promise", and the "running gag" sense: the first sense and half of them agree.
    expect(
      meaningsAgree(
        promise,
        [['promise', 'appointment'], ['something expected or predictable (e.g. running gag)']],
        DERIVATION_CATEGORY.HONORIFIC_PREFIX,
      ),
    ).toBe(true);
    // A word whose first meaning has nothing of the base is its own word.
    expect(
      meaningsAgree([['to see', 'to look']], [['discerning eye', 'judgment'], ['to see']], DERIVATION_CATEGORY.SUGIRU),
    ).toBe(false);
    // The rule's own meaning counts: "to overeat" shares no word with "to eat", "too much" does the work.
    expect(meaningsAgree([['to eat']], [['to overeat', 'to eat too much']], DERIVATION_CATEGORY.SUGIRU)).toBe(true);
  });
});

describe('derivation groups', () => {
  it('uses the defaults until the reader chooses, and an empty choice means none', async () => {
    const { effectiveDerivationGroups, derivationCategoriesFor } = await import('@app/services/dictionary/derivations');
    const defaults = effectiveDerivationGroups(null);
    expect(defaults).toContain('honorific');
    expect(defaults).not.toContain('masuStem');
    expect(effectiveDerivationGroups([])).toEqual([]);
    expect(derivationCategoriesFor(defaults).has(DERIVATION_CATEGORY.RA_NUKI_POTENTIAL)).toBe(true);
    expect(derivationCategoriesFor(defaults).has(DERIVATION_CATEGORY.MASU_STEM_NOUN)).toBe(false);
  });
});
