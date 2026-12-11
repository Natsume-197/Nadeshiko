import { describe, expect, it } from 'vitest';
import {
  classifyJunimorphScope,
  classifyTentenScope,
  classifyYomitanScope,
  diffLedger,
  evaluateJunimorph,
  evaluateTenten,
  evaluateYomitan,
  isVerbTag,
  matchesTentenWordType,
  matchesYomitanRule,
} from '../../../scripts/deconjugatorEval/evaluate';
import {
  extractJunimorphCases,
  extractTentenCases,
  extractYomitanCases,
  findMatchingBracket,
  TENTEN_WORD_TYPE,
} from '../../../scripts/deconjugatorEval/extract';
import type { ReferenceSourceSpec } from '../../../scripts/deconjugatorEval/sources';

const FAKE_SPEC: ReferenceSourceSpec = {
  name: 'yomitan',
  repo: 'example/fixture',
  commit: '0000000000000000000000000000000000000000',
  path: 'fixture.js',
  ledgerFile: 'fixture.txt',
};

describe('deconjugatorEval extractors', () => {
  it('finds matching brackets while skipping strings and comments', () => {
    const src = 'const x = ["]", /* ] */ // ]\n [1, 2]];';
    const open = src.indexOf('[');
    expect(findMatchingBracket(src, open, '[', ']')).toBe(src.lastIndexOf(']'));
  });

  it('extracts positive and negative Yomitan cases (including null reasons)', () => {
    const fixture = `
      const tests = [
        {
          category: 'ichidan verbs',
          valid: true,
          tests: [
            {term: '食べる', source: '食べた', rule: 'v1', reasons: ['-た']},
            {term: '食べる', source: '食べる', rule: 'v1', reasons: []},
          ],
        },
        {
          category: 'incorrect chains',
          valid: false,
          tests: [
            {term: '食べる', source: '食べられられ', rule: 'v1', reasons: null},
          ],
        },
      ];
    `;
    expect(extractYomitanCases(fixture)).toEqual([
      { category: 'ichidan verbs', valid: true, surface: '食べた', expected: '食べる', rule: 'v1', reasons: ['-た'] },
      { category: 'ichidan verbs', valid: true, surface: '食べる', expected: '食べる', rule: 'v1', reasons: [] },
      {
        category: 'incorrect chains',
        valid: false,
        surface: '食べられられ',
        expected: '食べる',
        rule: 'v1',
        reasons: [],
      },
    ]);
  });

  it('extracts single-call, array, swapped-order and negative 10ten blocks', () => {
    const fixture = `
      describe('deinflect', () => {
        it('performs de-inflection', () => {
          const result = deinflect('走ります');
          const match = result.find((candidate) => candidate.word === '走る');
          expect(match).toEqual({ reasonChains: [[Reason.Polite]], type: 2, word: '走る' });
        });

        it('deinflects all forms of する', () => {
          const cases = [['した', [Reason.Past]]];
          for (const [inflected, reasons] of cases) {
            const result = deinflect(inflected as string);
            const match = result.find((candidate) => candidate.word == 'する' && candidate.type & WordType.SuruVerb);
            expect(match).toBeDefined();
          }
        });

        it('deinflects additional forms of special class suru-verbs', () => {
          const cases = [['発する', '発さない', [Reason.Irregular, Reason.Negative]]];
          for (const [plain, inflected, reasons] of cases) {
            const result = deinflect(inflected as string);
            const match = result.find((candidate) => candidate.word == plain);
            expect(match!.type).toEqual(WordType.SpecialSuruVerb);
          }
        });

        it('does NOT allow duplicates in the reason chain', () => {
          const cases = ['見させさせる'];
          for (const inflected of cases) {
            const result = deinflect(inflected);
            const match = result.find((candidate) => candidate.word === '見る' && candidate.type & WordType.IchidanVerb);
            expect(match).toBeUndefined();
          }
        });
      });
    `;

    expect(extractTentenCases(fixture)).toEqual([
      { block: 'performs de-inflection', valid: true, surface: '走ります', expected: '走る', wordTypeMask: 2 },
      {
        block: 'deinflects all forms of する',
        valid: true,
        surface: 'した',
        expected: 'する',
        wordTypeMask: TENTEN_WORD_TYPE.SuruVerb,
      },
      {
        block: 'deinflects additional forms of special class suru-verbs',
        valid: true,
        surface: '発さない',
        expected: '発する',
        wordTypeMask: TENTEN_WORD_TYPE.SpecialSuruVerb,
      },
      {
        block: 'does NOT allow duplicates in the reason chain',
        valid: false,
        surface: '見させさせる',
        expected: '見る',
        wordTypeMask: TENTEN_WORD_TYPE.IchidanVerb,
      },
    ]);
  });

  it('extracts J-UniMorph TSV rows and ignores blank lines', () => {
    const tsv = '会う\t会った\tV;PST;PFV\n\n# comment\n食べる\t食べない\tV;PRS;IPFV;NEG\n';
    expect(extractJunimorphCases(tsv)).toEqual([
      { lemma: '会う', surface: '会った', features: 'V;PST;PFV' },
      { lemma: '食べる', surface: '食べない', features: 'V;PRS;IPFV;NEG' },
    ]);
  });
});

describe('deconjugatorEval POS matching and scope classification', () => {
  it('matches Yomitan rule classes and rejects stem tags', () => {
    expect(matchesYomitanRule('v1', 'v1')).toBe(true);
    expect(matchesYomitanRule('v1-s', 'v1d')).toBe(true);
    expect(matchesYomitanRule('v5k-s', 'v5')).toBe(true);
    expect(matchesYomitanRule('vk', 'vk')).toBe(true);
    expect(matchesYomitanRule('v1', 'vk')).toBe(false);
    expect(matchesYomitanRule('vs-s', 'vs')).toBe(true);
    expect(matchesYomitanRule('adj-ix', 'adj-i')).toBe(true);
    expect(matchesYomitanRule('stem-ren', null)).toBe(false);
    expect(matchesYomitanRule('v5r', null)).toBe(true);
  });

  it('matches 10ten WordType bitmasks', () => {
    expect(matchesTentenWordType('v5r', TENTEN_WORD_TYPE.GodanVerb)).toBe(true);
    expect(matchesTentenWordType('v1', TENTEN_WORD_TYPE.IchidanVerb | TENTEN_WORD_TYPE.KuruVerb)).toBe(true);
    expect(matchesTentenWordType('vk', TENTEN_WORD_TYPE.IchidanVerb | TENTEN_WORD_TYPE.KuruVerb)).toBe(true);
    expect(matchesTentenWordType('vs-s', TENTEN_WORD_TYPE.SpecialSuruVerb)).toBe(true);
    expect(matchesTentenWordType('vs-i', TENTEN_WORD_TYPE.SpecialSuruVerb)).toBe(false);
    expect(matchesTentenWordType('stem-ren-less', TENTEN_WORD_TYPE.GodanVerb)).toBe(false);
  });

  it('checks real verb tags for J-UniMorph', () => {
    expect(isVerbTag('v1')).toBe(true);
    expect(isVerbTag('v5k-s')).toBe(true);
    expect(isVerbTag('vk')).toBe(true);
    expect(isVerbTag('vs-i')).toBe(true);
    expect(isVerbTag('adj-i')).toBe(false);
    expect(isVerbTag('stem-ren')).toBe(false);
  });

  it('separates single-token and split-token cases cleanly', () => {
    expect(
      classifyYomitanScope({
        category: 'ichidan',
        valid: true,
        surface: '食べやがる',
        expected: '食べる',
        rule: 'v1',
        reasons: ['-やがる'],
      }),
    ).toBe('split-token');
    expect(
      classifyYomitanScope({
        category: 'ichidan',
        valid: true,
        surface: '食べた',
        expected: '食べる',
        rule: 'v1',
        reasons: ['-た'],
      }),
    ).toBe('single-token');
    expect(
      classifyTentenScope({
        block: 'deinflects になる as respectful speech',
        valid: true,
        surface: '読みになります',
        expected: '読む',
        wordTypeMask: null,
      }),
    ).toBe('split-token');
    expect(classifyJunimorphScope({ lemma: '会う', surface: 'お会いになる', features: 'V;FORM;ELEV;PRS;IPFV' })).toBe(
      'split-token',
    );
    expect(classifyJunimorphScope({ lemma: '会う', surface: '会うだろう', features: 'V;PRS;IPFV;PROSP' })).toBe(
      'split-token',
    );
    expect(
      classifyJunimorphScope({ lemma: '会う', surface: '会わせていただく', features: 'V;FORM;HUMB;PRS;IPFV;PERM' }),
    ).toBe('single-token');
    expect(classifyJunimorphScope({ lemma: '会う', surface: '会った', features: 'V;PST;PFV' })).toBe('single-token');
  });
});

describe('deconjugatorEval evaluation and ledger diffing', () => {
  it('evaluates Yomitan, 10ten and J-UniMorph suites and formats deterministic ledgers', () => {
    const yom = evaluateYomitan(FAKE_SPEC, [
      { category: 'ichidan', valid: true, surface: '食べた', expected: '食べる', rule: 'v1', reasons: ['-た'] },
      { category: 'ichidan', valid: true, surface: '食べやがる', expected: '食べる', rule: 'v1', reasons: ['-やがる'] },
    ]);
    expect(yom.summary.passed).toBe(1);
    expect(yom.summary.failed).toBe(1);
    expect(yom.ledger).toContain('食べやがる -> 食べる\tmissed');

    const ten = evaluateTenten(FAKE_SPEC, [
      { block: 'basic', valid: true, surface: '走ります', expected: '走る', wordTypeMask: TENTEN_WORD_TYPE.GodanVerb },
    ]);
    expect(ten.summary.passed).toBe(1);
    expect(ten.summary.failed).toBe(0);

    const jm = evaluateJunimorph(FAKE_SPEC, [
      { lemma: '会う', surface: '会った', features: 'V;PST;PFV' },
      { lemma: '会う', surface: '会うだろう', features: 'V;PRS;IPFV;PROSP' },
    ]);
    expect(jm.summary.singleTokenPassed).toBe(1);
    expect(jm.summary.splitTokenPassed).toBe(0);
    expect(jm.ledger).toContain('split-token\tV;PRS;IPFV;PROSP\t1/1');
  });

  it('detects added and removed ledger entries while ignoring header comments', () => {
    const before = '# header 1\nsingle-token\ta\tx -> y\tmissed\nsingle-token\tb\tp -> q\tmissed\n';
    const after = '# header 2\nsingle-token\tb\tp -> q\tmissed\nsingle-token\tc\tm -> n\tmissed\n';
    expect(diffLedger(before, after)).toEqual({
      added: ['single-token\tc\tm -> n\tmissed'],
      removed: ['single-token\ta\tx -> y\tmissed'],
    });
  });
});
