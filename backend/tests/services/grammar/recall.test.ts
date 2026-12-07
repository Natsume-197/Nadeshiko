import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { matchRule } from '@app/services/grammar/matcher';

/**
 * Tokens with an explicit reading. `toks()` in matcher.test.ts leaves `r` empty, and the godan-passive
 * split is decided on the katakana reading.
 */
function toks(...specs: Array<[string, string?, string?, string?, string[]?, string?, string?]>): SlimToken[] {
  let at = 0;
  return specs.map(([s, d = s, pt = 'noun', kind = 'word', labels, base, r = '']) => {
    const token: SlimToken = { s, d, r, b: at, e: at + s.length, p: '', pt, kind };
    if (labels) token.inflection = { labels, base: base ?? d };
    at += s.length;
    return token;
  });
}

const bySlug = new Map(loadGrammarPoints().map((p) => [p.slug, p]));
const point = (slug: string) => {
  const p = bySlug.get(slug);
  if (!p) throw new Error(`missing grammar point ${slug}`);
  return p;
};

describe('low-recall grammar points', () => {
  it('tags godan 怒られる and やられる as passive, and leaves ichidan られる as potential', () => {
    const passive = point('passive');
    const potential = point('potential');

    const okorareru = toks(['怒られる', '怒る', 'verb', 'inflected', ['potential / passive'], '怒る', 'オコラレル']);
    expect(matchRule(okorareru, passive)).toHaveLength(1);
    expect(matchRule(okorareru, potential)).toHaveLength(0);

    const yarareru = toks(['やられる', 'やられる', 'verb', 'word', undefined, undefined, 'ヤラレル']);
    expect(matchRule(yarareru, passive)).toHaveLength(1);
    expect(matchRule(yarareru, potential)).toHaveLength(0);

    const iwareru = toks(['言われる', '言う', 'verb', 'inflected', ['potential / passive'], '言う', 'イワレル']);
    expect(matchRule(iwareru, passive)).toHaveLength(1);
    expect(matchRule(iwareru, potential)).toHaveLength(0);

    const taberareru = toks([
      '食べられる',
      '食べる',
      'verb',
      'inflected',
      ['potential / passive'],
      '食べる',
      'タベラレル',
    ]);
    expect(matchRule(taberareru, potential)).toHaveLength(1);
    expect(matchRule(taberareru, passive)).toHaveLength(0);

    const korareru = toks(['来られる', '来る', 'verb', 'inflected', ['potential / passive'], '来る', 'コラレル']);
    expect(matchRule(korareru, potential)).toHaveLength(1);
    expect(matchRule(korareru, passive)).toHaveLength(0);

    const orareru = toks(['おられる', 'おる', 'verb', 'inflected', ['potential / passive'], 'おる', 'オラレル']);
    expect(matchRule(orareru, potential)).toHaveLength(1);
    expect(matchRule(orareru, passive)).toHaveLength(0);

    const tsukurareta = toks([
      '作られた',
      '作る',
      'verb',
      'inflected',
      ['past', 'potential / passive'],
      '作る',
      'ツクラレタ',
    ]);
    expect(matchRule(tsukurareta, passive)).toHaveLength(1);
    expect(matchRule(tsukurareta, potential)).toHaveLength(0);

    const bareta = toks(['バレた', 'ばれる', 'verb', 'inflected', ['past'], 'ばれる', 'バレタ']);
    expect(matchRule(bareta, passive)).toHaveLength(0);
    expect(
      matchRule(toks(['バレンタイン', 'バレンタイン', 'noun', 'word', undefined, undefined, 'バレンタイン']), passive),
    ).toHaveLength(0);
  });

  it('matches かくなる上は and not location or honorific 上は', () => {
    const ueWa = point('ue-wa');
    expect(
      matchRule(toks(['かくなる上は', 'かくなる上は', '', 'word', undefined, undefined, 'カクナルウエハ']), ueWa),
    ).toHaveLength(1);
    expect(matchRule(toks(['やる', 'やる', 'verb'], ['上', '上', 'noun'], ['は', 'は', 'prt']), ueWa)).toHaveLength(1);
    expect(
      matchRule(toks(['上は', '上は', 'conj', 'word', undefined, undefined, 'ウエハ'], ['危険', '危険', 'noun']), ueWa),
    ).toHaveLength(0);
    expect(matchRule(toks(['父上', '父上', 'noun'], ['は', 'は', 'prt']), ueWa)).toHaveLength(0);
    expect(matchRule(toks(['理論上', '理論上', 'adv'], ['は', 'は', 'prt']), ueWa)).toHaveLength(0);
  });

  it('matches fused めったにない, に限らず, とあれば, には及ばない, 言わんばかりに, ときたら', () => {
    expect(matchRule(toks(['めったにない', 'めったにない', 'adj']), point('mettani-nai'))).toHaveLength(1);
    expect(
      matchRule(toks(['めったに', 'めったに', 'adv'], ['ない', 'ない', 'adj']), point('mettani-nai')),
    ).toHaveLength(1);

    expect(matchRule(toks(['に限らず', 'に限らず', 'conj']), point('ni-kagirazu'))).toHaveLength(1);
    expect(matchRule(toks(['にかぎらず', 'にかぎらず', 'conj']), point('ni-kagirazu'))).toHaveLength(1);

    expect(matchRule(toks(['とあれば', 'とあれば', 'conj']), point('to-areba'))).toHaveLength(1);
    expect(
      matchRule(toks(['花', '花', 'noun'], ['が', 'が', 'prt'], ['あれば', 'ある', 'verb']), point('to-areba')),
    ).toHaveLength(0);

    const oyobanai = point('ni-oyobanai');
    expect(matchRule(toks(['には及ばない', 'には及ばない', '', 'word']), oyobanai)).toHaveLength(1);
    expect(matchRule(toks(['礼には及ばない', '礼には及ばない', '', 'word']), oyobanai)).toHaveLength(1);
    expect(
      matchRule(toks(['には', 'には', 'exp', 'expression'], ['及ばない', '及ばない', '', 'word']), oyobanai),
    ).toHaveLength(1);

    const bakari = point('n-bakari-ni');
    expect(matchRule(toks(['言わんばかり', '言わんばかり', 'adv'], ['に', 'に', 'prt']), bakari)).toHaveLength(1);
    expect(
      matchRule(
        toks(
          ['食いつかん', '食いつく', 'verb', 'inflected', ['negative (〜ん)']],
          ['ばかりに', 'ばかりに', 'exp', 'expression'],
        ),
        bakari,
      ),
    ).toHaveLength(1);
    expect(matchRule(toks(['空腹', '空腹', 'noun'], ['ばかり', 'ばかり', 'prt']), bakari)).toHaveLength(0);

    const kitara = point('to-kitara');
    expect(matchRule(toks(['ときたら', 'ときたら', '', 'word']), kitara)).toHaveLength(1);
    expect(
      matchRule(toks(['帰ってきたら', '帰る', 'verb', 'inflected', ['conditional (〜たら)']]), kitara),
    ).toHaveLength(0);
  });

  it('matches suffix and fused めいた, not やめい or きらめく', () => {
    const meku = point('meku');
    expect(matchRule(toks(['謎めいた', '謎めいた', '', 'word']), meku)).toHaveLength(1);
    expect(
      matchRule(toks(['パズル', 'パズル', 'noun'], ['めいた', 'めく', 'suf', 'inflected', ['past'], 'めく']), meku),
    ).toHaveLength(1);
    expect(matchRule(toks(['色めく', '色めく', 'verb']), meku)).toHaveLength(1);
    expect(matchRule(toks(['やめい', 'やめる', 'verb']), meku)).toHaveLength(0);
    expect(matchRule(toks(['きらめく', 'きらめく', 'verb']), meku)).toHaveLength(0);
  });

  it('matches をもって when the parser lemmatizes it as もつ, and fused 身をもって', () => {
    const motte = point('wo-motte');
    expect(
      matchRule(
        toks(
          ['本日', '本日', 'noun'],
          ['を', 'を', 'prt'],
          ['もって', 'もつ', 'verb', 'inflected', ['te-form'], 'もつ'],
        ),
        motte,
      ),
    ).toHaveLength(1);
    expect(matchRule(toks(['身をもって', '身をもって', '', 'word']), motte)).toHaveLength(1);
    expect(matchRule(toks(['を以て', 'を以て', '', 'word']), motte)).toHaveLength(1);
    expect(
      matchRule(
        toks(['場', '場', 'noun'], ['を', 'を', 'prt'], ['以て', '以つ', 'verb', 'inflected', ['imperative'], '以つ']),
        motte,
      ),
    ).toHaveLength(1);
  });

  it('rejects quotative とは思えない and keeps surprise とは', () => {
    const toWa = point('to-wa');
    expect(
      matchRule(
        toks(
          ['できる', 'できる', 'verb'],
          ['とは', 'とは', 'exp', 'expression'],
          ['思えない', '思える', 'verb', 'inflected', ['negative'], '思える'],
        ),
        toWa,
      ),
    ).toHaveLength(0);
    expect(
      matchRule(
        toks(['合格した', '合格する', 'verb', 'inflected', ['past']], ['とは', 'とは', 'exp', 'expression']),
        toWa,
      ),
    ).toHaveLength(1);
    expect(
      matchRule(
        toks(['できる', 'できる', 'verb'], ['とは', 'とは', 'exp', 'expression'], ['思わず', '思わず', 'adv']),
        toWa,
      ),
    ).toHaveLength(0);
  });
});
