import { describe, expect, it } from 'vitest';
import { type CombineContext, fromMorpheme, type Group, InMemoryLexicon } from '@app/services/parser/combine';
import { toKatakana } from '@app/services/parser/combine/kana';
import { applyCollocations, resolveOrphanDeverbalNoun } from '@app/services/parser/combine/stages/forms';
import { assignKinds } from '@app/services/parser/combine/stages/kinds';
import { repairLemmas } from '@app/services/parser/combine/stages/lemma';
import { deconjugate } from '@app/services/parser/deconjugator';
import type { Morpheme } from '@app/services/parser/sudachi';

const NOUN = '名詞,普通名詞,一般';
const VERB = '動詞,一般';
const CASE = '助詞,格助詞';
const AUX = '助動詞';
const SUFFIX = '接尾辞,名詞的,一般';

type Tok = [s: string, pos: string, d?: string, r?: string];

function sentence(...tokens: Tok[]): Group[] {
  let b = 0;
  return tokens.map(([s, pos, d = s, r]) => {
    const e = b + [...s].length;
    const fields = [...pos.split(','), '*', '*', '*', '*', '*', '*'].slice(0, 6) as Morpheme['pos'];
    const morpheme: Morpheme = { s, b, e, pos: fields, d, n: d, r: r ?? toKatakana(s), a: [] };
    b = e;
    return fromMorpheme(morpheme);
  });
}

const view = (list: readonly Group[]) => list.map((group) => [group.s, group.d, group.cls]);

describe('resolveOrphanDeverbalNoun', () => {
  const lexicon = new InMemoryLexicon(['用事'], { verb: ['探す'], noun: ['話し'], suf: ['捜し'] });
  const ctx: CombineContext = { lexicon, deconjugate };

  it('reads 探し with no noun before it as 探す (用事なら|探し|に)', () => {
    const out = resolveOrphanDeverbalNoun(
      sentence(['用事', NOUN], ['なら', AUX, 'だ'], ['探し', NOUN], ['に', CASE], ['行く', VERB]),
      ctx,
    );
    expect(view(out)[2]).toEqual(['探し', '探す', 'Verb']);
  });

  it('reads a suffix-only spelling at the start of a sentence as the verb', () => {
    const out = resolveOrphanDeverbalNoun(sentence(['捜し', SUFFIX], ['に', CASE]), {
      ...ctx,
      lexicon: new InMemoryLexicon([], { verb: ['捜す'], suf: ['捜し'] }),
    });
    expect(view(out)[0]).toEqual(['捜し', '捜す', 'Verb']);
  });

  it('keeps it after a noun host (宝|探し) and keeps real nouns (話し)', () => {
    const afterNoun = sentence(['宝', NOUN], ['探し', NOUN]);
    expect(resolveOrphanDeverbalNoun(afterNoun, ctx)).toBe(afterNoun);
    const noun = sentence(['なら', AUX, 'だ'], ['話し', NOUN]);
    expect(resolveOrphanDeverbalNoun(noun, ctx)).toBe(noun);
  });
});

describe('applyCollocations', () => {
  const lexicon = new InMemoryLexicon([]);
  lexicon.addWord(1, [
    { text: '弾く', kana: false },
    { text: 'ひく', kana: true },
  ]);
  lexicon.addCollocation('ピアノ', 'を', 'ひく', '弾く');
  lexicon.addCollocation('ピアノ', 'は', 'ひく', '弾く');
  lexicon.addCollocation('風邪', 'を', 'ひく', '引く');
  const ctx: CombineContext = { lexicon, deconjugate };

  it('names a kana verb after noun + particle and preserves its inflection chain (ピアノを|ひいた → 弾く)', () => {
    const out = applyCollocations(sentence(['ピアノ', NOUN], ['を', CASE], ['ひいた', VERB, 'ひく']), ctx);
    expect(view(out)[2]).toEqual(['ひいた', '弾く', 'Verb']);
    expect(out[2]?.deconjugation?.text).toBe('弾く');
    expect(out[2]?.deconjugation?.process).toContain('past');
  });

  it('files も under は', () => {
    const out = applyCollocations(sentence(['ピアノ', NOUN], ['も', '助詞,係助詞'], ['ひいた', VERB, 'ひく']), ctx);
    expect(out[2]?.d).toBe('弾く');
  });

  it('leaves a verb alone when the table names a verb not read that way, or has no row', () => {
    const wrongReading = sentence(['風邪', NOUN], ['を', CASE], ['ひいた', VERB, 'ひく']);
    expect(applyCollocations(wrongReading, ctx)).toBe(wrongReading);
    const noRow = sentence(['ピアノ', NOUN], ['に', CASE], ['ひいた', VERB, 'ひく']);
    expect(applyCollocations(noRow, ctx)).toBe(noRow);
    const kanji = sentence(['ピアノ', NOUN], ['を', CASE], ['引いた', VERB, '引く']);
    expect(applyCollocations(kanji, ctx)).toBe(kanji);
  });

  it('leaves the usual kana spelling of a common word alone (マッチを|する stays する)', () => {
    const usual = new InMemoryLexicon([], { 'usual-kana': ['する'] });
    usual.addWord(2, [
      { text: '擦る', kana: false },
      { text: 'する', kana: true },
    ]);
    usual.addCollocation('マッチ', 'を', 'する', '擦る');
    const input = sentence(['マッチ', NOUN], ['を', CASE], ['した', VERB, 'する']);
    expect(applyCollocations(input, { lexicon: usual, deconjugate })).toBe(input);
  });
});

describe('repairLemmas', () => {
  const lexicon = new InMemoryLexicon([], { verb: ['信じる', '分かりかねる', '荒れる', 'あれる'] });
  const ctx: CombineContext = { lexicon, deconjugate };

  it('modernises literary ずる lemmas to じる when the surface uses the じ stem (信じている → 信じる)', () => {
    const morpheme: Morpheme = {
      s: '信じている',
      b: 0,
      e: 5,
      pos: ['動詞', '一般', '*', '*', 'サ行変格', '連用形-一般'],
      d: '信ずる',
      n: '信じる',
      r: 'シンジテイル',
      a: [],
    };
    const [out] = repairLemmas([fromMorpheme(morpheme)], ctx);
    expect(out?.d).toBe('信じる');
    expect(out?.deconjugation?.process).toContain('teiru');
  });

  it('keeps literary ずる when the surface explicitly writes ず or ぜ (信ぜぬ)', () => {
    const morpheme: Morpheme = {
      s: '信ぜぬ',
      b: 0,
      e: 3,
      pos: ['動詞', '一般', '*', '*', 'サ行変格', '未然形-一般'],
      d: '信ずる',
      n: '信じる',
      r: 'シンゼヌ',
      a: [],
    };
    const [out] = repairLemmas([fromMorpheme(morpheme)], ctx);
    expect(out?.d).toBe('信ずる');
  });

  it('normalises inflected user-dict verb entries using their base in `n` (分かりかねます → 分かりかねる)', () => {
    const morpheme: Morpheme = {
      s: '分かりかねます',
      b: 0,
      e: 7,
      pos: ['動詞', '一般', '*', '*', '*', '*'],
      d: '分かりかねます',
      n: '分かりかねる',
      r: 'ワカリカネマス',
      a: [],
    };
    const [out] = repairLemmas([fromMorpheme(morpheme)], ctx);
    expect(out?.d).toBe('分かりかねる');
    expect(out?.deconjugation?.process).toContain('polite');
  });

  it('repairs kana あれている mislemmatised as ある to あれる while keeping あれば as ある', () => {
    const rough = sentence(['あれている', VERB, 'ある']);
    const [out] = repairLemmas(rough, ctx);
    expect(out?.d).toBe('あれる');
    expect(out?.deconjugation?.process).toContain('teiru');

    const cond = sentence(['あれば', VERB, 'ある']);
    const [condOut] = repairLemmas(cond, ctx);
    expect(condOut?.d).toBe('ある');
  });
});

describe('assignKinds', () => {
  const ctx: CombineContext = { lexicon: new InMemoryLexicon([]), deconjugate };

  it('does not attach verb imperative chains to na-adjectives or nouns with adnominal な', () => {
    const [mattou] = assignKinds(sentence(['まっとうな', '形状詞,一般,*,*,*,*', 'まっとう']), ctx);
    const [positive] = assignKinds(sentence(['ポジティブな', '名詞,普通名詞,形状詞可能,*,*,*', 'ポジティブ']), ctx);
    expect(mattou?.deconjugation).toBeNull();
    expect(positive?.deconjugation).toBeNull();
  });

  it('respects ichidan vs godan conjugation class on head verbs while preserving compound verbs', () => {
    const [oboero] = assignKinds(sentence(['覚えろっ', '動詞,一般,*,*,下一段-ア行,命令形', '覚える']), ctx);
    const [kaero] = assignKinds(sentence(['帰ろっ', '動詞,一般,*,*,五段-ラ行,意志推量形', '帰る']), ctx);
    const [okurareru] = assignKinds(sentence(['送られる', '動詞,一般,*,*,五段-ラ行,連用形-一般', '送る']), ctx);
    expect(oboero?.deconjugation).toBeNull();
    expect(kaero?.deconjugation?.process).toEqual(['shortened volitional']);
    expect(okurareru?.deconjugation?.process).toEqual(['passive', "('a' stem)"]);

    // Compound verbs whose first member has a different dictionary form keep their ending verb's chain.
    const ari = sentence(['あり得ない', '動詞,非自立可能,*,*,五段-ラ行,連用形-一般', 'ある'])[0] as Group;
    const [ariEnai] = assignKinds([{ ...ari, d: 'あり得る', n: 'あり得る' }], ctx);
    expect(ariEnai?.deconjugation?.process).toContain('negative');
  });
});
