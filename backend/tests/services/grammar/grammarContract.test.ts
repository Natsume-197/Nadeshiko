import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { matchRule } from '@app/services/grammar/matcher';
import { combine } from '@app/services/parser/combine';
import { toSlimToken } from '@app/services/parser/nadeshiko';
import { morphemes } from '../parser/combine/fixtures';
import { ctx } from '../parser/combine/testLexicon';

const bySlug = new Map(loadGrammarPoints().map((p) => [p.slug, p]));
const point = (slug: string) => {
  const p = bySlug.get(slug);
  if (!p) throw new Error(`Unknown grammar point in contract test: ${slug}`);
  return p;
};

/** Run the real Nadeshiko parser pipeline (`combine` + `deconjugator` + `labels` + `toSlimToken`) on Sudachi fixtures. */
function parseSentence(text: string): SlimToken[] {
  return combine(morphemes(text), ctx).map((group) => toSlimToken(group, text, new Map()));
}

/**
 * End-to-end contract between the parser (`backend/app/services/parser/`) and the grammar matcher/rules.
 *
 * Unlike synthetic token tests, these run the real parser stages on captured Sudachi output so any parser
 * refactor (grouping, `pt`, `kind`, or `inflection.labels`) immediately fails CI if it breaks grammar detection.
 */
describe('parser -> grammar end-to-end contract', () => {
  const cases: Array<{ sentence: string; mustMatch?: string[]; mustNotMatch?: string[] }> = [
    { sentence: 'さすがは内家拳の達人と言われるお方', mustMatch: ['passive'], mustNotMatch: ['potential'] },
    { sentence: '食べさせられた', mustMatch: ['causative-passive'], mustNotMatch: ['potential', 'passive'] },
    { sentence: '待ってて', mustMatch: ['te-iru'] },
    { sentence: 'かもしれない', mustMatch: ['kamoshirenai'] },
    { sentence: '降りそう', mustMatch: ['sou-da-looks'], mustNotMatch: ['sou-da-hearsay'] },
    { sentence: '来そう', mustMatch: ['sou-da-looks'], mustNotMatch: ['sou-da-hearsay'] },
    { sentence: '行けば', mustMatch: ['ba'], mustNotMatch: ['potential'] },
    { sentence: '遊びに来た', mustMatch: ['ni-iku'] },
    { sentence: '何も指示してこない', mustMatch: ['te-kuru'], mustNotMatch: ['te-iku'] },
    { sentence: '帰ってきたたわけ', mustNotMatch: ['te-iku'] },
    { sentence: '食べちゃった', mustMatch: ['te-shimau'] },
    { sentence: '書いてある', mustMatch: ['te-aru'] },
    { sentence: '犬っていう動物', mustMatch: ['to-iu'] },
  ];

  for (const { sentence, mustMatch = [], mustNotMatch = [] } of cases) {
    it(`parses and matches "${sentence}"`, () => {
      const tokens = parseSentence(sentence);
      for (const slug of mustMatch) {
        expect(matchRule(tokens, point(slug)).length, `expected "${sentence}" to match ${slug}`).toBeGreaterThan(0);
      }
      for (const slug of mustNotMatch) {
        expect(matchRule(tokens, point(slug)).length, `expected "${sentence}" NOT to match ${slug}`).toBe(0);
      }
    });
  }
});

/** Build SlimTokens from real production token shapes (preserving exact `pt`/`kind`/`inflection` quirks). */
function rawToks(
  ...specs: Array<{ s: string; d?: string; pt?: string; kind?: string; labels?: string[]; base?: string }>
): SlimToken[] {
  let at = 0;
  return specs.map(({ s, d = s, pt, kind = 'word', labels, base }) => {
    const token: SlimToken = { s, d, r: '', b: at, e: at + s.length, p: '', kind, ...(pt !== undefined ? { pt } : {}) };
    if (labels) token.inflection = { labels, base: base ?? d };
    at += s.length;
    return token;
  });
}

describe('production token snapshot contract (precision & recall)', () => {
  const snapshots: Array<{
    name: string;
    tokens: SlimToken[];
    mustMatch?: string[];
    mustNotMatch?: string[];
  }> = [
    {
      name: '負けるわけにはいかない (missing pt on merged expression)',
      tokens: rawToks({ s: '負ける', pt: 'verb' }, { s: 'わけにはいかない' }),
      mustMatch: ['wake-ni-wa-ikanai'],
    },
    {
      name: '恐れがある (merged expression)',
      tokens: rawToks(
        { s: '感染', pt: 'noun' },
        { s: 'の', pt: 'prt', kind: 'function' },
        { s: '恐れがある', kind: 'expression' },
      ),
      mustMatch: ['osore-ga-aru'],
    },
    {
      name: 'ソフト会社だの、シナリオだの (split だ + の paired)',
      tokens: rawToks(
        { s: '会社', pt: 'noun' },
        { s: 'だ', pt: 'aux', kind: 'function' },
        { s: 'の', pt: 'prt', kind: 'function' },
        { s: 'シナリオ', pt: 'noun' },
        { s: 'だ', pt: 'aux', kind: 'function' },
        { s: 'の', pt: 'prt', kind: 'function' },
      ),
      mustMatch: ['dano'],
    },
    {
      name: '治さなあかん (Kansai split なあ + かん)',
      tokens: rawToks(
        { s: '治さ', d: '治す', pt: 'verb', kind: 'inflected' },
        { s: 'なあ', pt: 'prt', kind: 'function' },
        { s: 'かん', pt: 'pref' },
      ),
      mustMatch: ['kansai-na-akan'],
    },
    {
      name: '感覚に至るまで (に + 至るまで exp)',
      tokens: rawToks(
        { s: '感覚', pt: 'noun' },
        { s: 'に', pt: 'prt', kind: 'function' },
        { s: '至るまで', pt: 'exp', kind: 'expression' },
      ),
      mustMatch: ['ni-itaru-made'],
    },
    {
      name: '生死にかかわらず (に + かかわらず word)',
      tokens: rawToks({ s: '生死', pt: 'noun' }, { s: 'に', pt: 'prt', kind: 'function' }, { s: 'かかわらず' }),
      mustMatch: ['ni-kakawarazu'],
    },
    {
      name: '逃げてもかまわない (unlabelled かまわない)',
      tokens: rawToks(
        { s: '逃げて', d: '逃げる', pt: 'verb', kind: 'inflected', labels: ['te-form'] },
        { s: 'も', pt: 'prt', kind: 'function' },
        { s: 'かまわない' },
      ),
      mustMatch: ['temo-kamawanai'],
    },
    {
      name: '帰りたまえ (s: たまえ, d: たまう)',
      tokens: rawToks(
        { s: '帰り', d: '帰る', pt: 'verb', kind: 'inflected', labels: ['continuative'] },
        { s: 'たまえ', d: 'たまう', pt: 'verb', kind: 'inflected', labels: ['imperative'] },
      ),
      mustMatch: ['tamae'],
    },
    {
      name: '亡くなったそうです (mislabeled looks like -> hearsay, not looks)',
      tokens: rawToks(
        { s: '亡くなったそう', d: '亡くなる', pt: 'verb', kind: 'inflected', labels: ['looks like (〜そう)'] },
        { s: 'です', pt: 'aux', kind: 'function' },
      ),
      mustMatch: ['sou-da-hearsay'],
      mustNotMatch: ['sou-da-looks'],
    },
    {
      name: 'かわいそうだ (must not match hearsay or looks)',
      tokens: rawToks({ s: 'かわいそう', pt: 'adj' }, { s: 'だ', pt: 'aux', kind: 'function' }),
      mustNotMatch: ['sou-da-hearsay', 'sou-da-looks'],
    },
    {
      name: 'スマホをなくして vs 私たちなくして',
      tokens: rawToks(
        { s: 'スマホ', pt: 'noun' },
        { s: 'を', pt: 'prt', kind: 'function' },
        { s: 'なくして', pt: 'verb' },
      ),
      mustNotMatch: ['nakushite'],
    },
    {
      name: '私たちなくして (noun + なくして)',
      tokens: rawToks({ s: '私たち', pt: 'noun' }, { s: 'なくして', pt: 'verb' }),
      mustMatch: ['nakushite'],
    },
    {
      name: '三年生である二人 (must not trigger de-are)',
      tokens: rawToks(
        { s: '三年生', pt: 'noun' },
        { s: 'である', pt: 'exp', kind: 'expression' },
        { s: '二人', pt: 'noun' },
      ),
      mustNotMatch: ['de-are'],
    },
    {
      name: '潜水艦による作戦 (must not trigger ni-yoru-to)',
      tokens: rawToks(
        { s: '潜水艦', pt: 'noun' },
        { s: 'による', pt: 'exp', kind: 'expression' },
        { s: '作戦', pt: 'noun' },
      ),
      mustNotMatch: ['ni-yoru-to'],
    },
  ];

  for (const { name, tokens, mustMatch = [], mustNotMatch = [] } of snapshots) {
    it(name, () => {
      for (const slug of mustMatch) {
        expect(matchRule(tokens, point(slug)).length, `expected ${name} to match ${slug}`).toBeGreaterThan(0);
      }
      for (const slug of mustNotMatch) {
        expect(matchRule(tokens, point(slug)).length, `expected ${name} NOT to match ${slug}`).toBe(0);
      }
    });
  }
});
