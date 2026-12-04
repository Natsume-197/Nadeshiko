import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints, loadGrammarUnits, parseGrammarPoint } from '@app/services/grammar/loadPoints';
import { type GrammarRule, matchRule, testToken } from '@app/services/grammar/matcher';

/** Build tokens from `surface/dict/pt/kind/labels` shorthand, offsets computed in order. */
function toks(...specs: Array<[string, string?, string?, string?, string[]?, string?]>): SlimToken[] {
  let at = 0;
  return specs.map(([s, d = s, pt = 'noun', kind = 'word', labels, base]) => {
    const token: SlimToken = { s, d, r: '', b: at, e: at + s.length, p: '', pt, kind };
    if (labels) token.inflection = { labels, base: base ?? d };
    at += s.length;
    return token;
  });
}

const rule = (patterns: GrammarRule['patterns']): GrammarRule => ({ slug: 'x', patterns });

describe('testToken', () => {
  const [tabetai] = toks(['食べたい', '食べる', 'verb', 'inflected', ['desiderative (〜たい)', 'polite']]);

  it('matches labels by prefix, outermost and in sequence', () => {
    expect(testToken(tabetai, { label: 'desiderative' })).toBe(true);
    expect(testToken(tabetai, { outer: 'polite' })).toBe(false);
    expect(testToken(tabetai, { labelSeq: ['desiderative', 'polite'] })).toBe(true);
    expect(testToken(tabetai, { labelSeq: ['polite', 'desiderative'] })).toBe(false);
  });

  it('uses the inflection base as lemma', () => {
    const [koudou] = toks(['行動している', '行動', 'noun', 'inflected', ['progressive'], '行動する']);
    expect(testToken(koudou, { lemma: '行動する' })).toBe(true);
    expect(testToken(koudou, { d: '行動' })).toBe(true);
  });

  it('combines anyOf and not', () => {
    expect(testToken(tabetai, { anyOf: [{ pt: 'adj' }, { pt: 'verb' }], not: { sRe: 'ない$' } })).toBe(true);
    expect(testToken(tabetai, { not: { pt: 'verb' } })).toBe(false);
  });
});

describe('matchRule', () => {
  const temoii = rule([{ seq: [{ sRe: '[てで]$' }, { s: 'も' }, { d: ['いい', '良い'] }] }]);

  it('finds a sequence and reports its character span', () => {
    const tokens = toks(
      ['これ', 'これ', 'pron'],
      ['食べて', '食べる', 'verb', 'inflected', ['te-form']],
      ['も'],
      ['いい'],
    );
    expect(matchRule(tokens, temoii)).toEqual([{ slug: 'x', b: 2, e: 8 }]);
  });

  it('ignores symbols between tokens', () => {
    const tokens = toks(['食べて', '食べる', 'verb'], ['、', '、', '', 'symbol'], ['も'], ['いい']);
    expect(matchRule(tokens, temoii)).toHaveLength(1);
  });

  it('checks the tokens before and after', () => {
    const kara = rule([{ seq: [{ s: 'から' }], before: { pt: 'verb' }, notAfter: { s: 'こそ' } }]);
    expect(matchRule(toks(['行く', '行く', 'verb'], ['から']), kara)).toHaveLength(1);
    expect(matchRule(toks(['駅'], ['から']), kara)).toHaveLength(0);
    expect(matchRule(toks(['から']), kara)).toHaveLength(0);
    expect(matchRule(toks(['行く', '行く', 'verb'], ['から'], ['こそ']), kara)).toHaveLength(0);
  });

  it('lets a gap skip tokens but not a sentence end', () => {
    const yori = rule([{ seq: [{ s: 'より' }, { gap: 3 }, { s: 'ほう' }] }]);
    expect(matchRule(toks(['犬'], ['より'], ['猫'], ['の'], ['ほう']), yori)).toEqual([{ slug: 'x', b: 1, e: 7 }]);
    expect(matchRule(toks(['より'], ['。', '。', '', 'symbol'], ['猫'], ['ほう']), yori)).toHaveLength(0);
    expect(matchRule(toks(['より'], ['a'], ['b'], ['c'], ['d'], ['ほう']), yori)).toHaveLength(0);
  });

  it('allows optional steps', () => {
    const aru = rule([{ seq: [{ s: 'こと' }, { s: 'が', optional: true }, { d: 'ある' }] }]);
    expect(matchRule(toks(['こと'], ['が'], ['ある']), aru)).toHaveLength(1);
    expect(matchRule(toks(['こと'], ['ある']), aru)).toHaveLength(1);
  });

  it('reports every non-overlapping match', () => {
    const tai = rule([{ seq: [{ label: 'desiderative' }] }]);
    const tokens = toks(
      ['見たい', '見る', 'verb', 'inflected', ['desiderative (〜たい)']],
      ['し'],
      ['食べたい', '食べる', 'verb', 'inflected', ['desiderative (〜たい)']],
    );
    expect(matchRule(tokens, tai)).toHaveLength(2);
  });
});

describe('grammar points', () => {
  const head = ['slug: a', 'level: N5', 'unit: 1', 'order: 1', 'pattern: a', ''].join('\n');
  const rule = 'rule: { patterns: [{ seq: [{ s: a }] }] }\n';
  const lines = (...parts: string[]) => `${parts.join('\n')}\n`;

  it('loads every point and unit in app/services/grammar/points', () => {
    const points = loadGrammarPoints();
    expect(points.length).toBeGreaterThanOrEqual(1);
    expect(points[0]?.level).toBe('N5');
    expect(loadGrammarUnits().filter((u) => u.level === 'N5').length).toBeGreaterThanOrEqual(7);
  });

  it('reads a full lesson text', () => {
    const point = loadGrammarPoints().find((p) => p.slug === 'te-mo-ii');
    expect(point?.text?.structure.standard.length).toBeGreaterThan(0);
    expect(point?.text?.usage[0]?.examples.length).toBeGreaterThan(0);
  });

  it('accepts a search-only point without text', () => {
    expect(parseGrammarPoint(`${head}lesson: false\n${rule}`, 'a.yml')).toMatchObject({ lesson: false, text: null });
  });

  it('rejects searchAs on a point that is itself a search filter', () => {
    expect(() => parseGrammarPoint(`${head}lesson: false\nsearchAs: b\n${rule}`, 'a.yml')).toThrow(/searchAs/);
  });

  it('rejects a lesson without its text, and a bad find', () => {
    expect(() => parseGrammarPoint(`${head}${rule}`, 'a.yml')).toThrow(/meaning/);
    const text = lines(
      'meaning: m',
      'summary: s',
      'details: { category: c, attachesTo: a, register: r }',
      "structure: { standard: [{ attachesTo: x, form: [{ t: a }], find: '(' }] }",
      'usage: [{ heading: h, paragraphs: [p] }]',
    );
    expect(() => parseGrammarPoint(`${head}${text}${rule}`, 'a.yml')).toThrow(/invalid regular expression/);
  });

  it('rejects a point without patterns', () => {
    expect(() => parseGrammarPoint(`${head}lesson: false\nrule: { patterns: [] }\n`, 'a.yml')).toThrow(
      /patterns is empty/,
    );
  });
});
