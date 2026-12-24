import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { compileGrammarRules } from '@app/services/grammar/matcher';

const matcher = compileGrammarRules(loadGrammarPoints());

function token(s: string, pt = 'noun', d = s, ...labels: string[]): SlimToken {
  return {
    s,
    d,
    pt,
    b: 0,
    e: s.length,
    p: '',
    r: '',
    kind: labels.length ? 'inflected' : pt === 'exp' ? 'expression' : 'word',
    ...(labels.length && { inflection: { base: d, labels } }),
  };
}

const verb = (s: string, d = s, ...labels: string[]) => token(s, 'verb', d, ...labels);
const adj = (s: string, d = s, ...labels: string[]) => token(s, 'adj', d, ...labels);
const exp = (s: string) => token(s, 'exp');
const prt = (s: string) => token(s, 'prt');

function matches(slug: string, tokens: SlimToken[]) {
  let offset = 0;
  return matcher
    .match(tokens.map((t) => ({ ...t, b: offset, e: (offset += t.s.length) })))
    .some((m) => m.slug === slug);
}

// Each row is a sentence the new filter should catch, then a look-alike it should leave alone.
const cases: [string, SlimToken[], SlimToken[]][] = [
  [
    'ppoi',
    [token('優等生'), token('っぽく', 'suf', 'っぽい', 'adverbial (〜く)')],
    [verb('すっぽかした', 'すっぽかす', 'past')],
  ],
  ['toori', [verb('言う'), token('とおり')], [token('大通り'), prt('を'), verb('歩く')]],
  ['toori', [token('そのとおり', 'exp')], [token('この通り'), prt('を'), verb('曲がる', '曲がる')]],
  ['toori', [token('おっしゃるとおり')], [token('通り'), prt('を'), verb('歩く')]],
  [
    'ni-oite',
    [token('点'), prt('に'), verb('おいて', 'おく', 'te-form')],
    [prt('に'), verb('おいて', 'おく', 'te-form'), token('ある')],
  ],
  [
    'ppanashi',
    [verb('走り', '走る', 'continuative'), token('っぱなし', 'suf')],
    [verb('ぶっ放した', 'ぶっ放す', 'past')],
  ],
  ['ppanashi', [token('開けっ放し')], [verb('打ちっ放し', '打ちっ放し')]],
  ['gachi', [adj('ありがち')], [token('う', 'intj'), adj('がち')]],
  ['gachi', [token('病気がちな', 'adj', '病気がち')], [token('がちょう')]],
  ['gachi', [adj('ありがち')], [token('がちゃん', 'adv')]],
  ['ta-totan', [verb('変えた', '変える', 'past'), token('途端')], [token('その'), token('途端')]],
  ['kawari-ni', [token('代わり'), prt('に'), verb('行く')], [token('代わり'), prt('を'), verb('頼む', '頼む')]],
  [
    'kire-nai',
    [verb('抱え', '抱える', 'continuative'), verb('切れない', '切れる', 'negative')],
    [verb('言い切れない', '言い切れる', 'negative')],
  ],
  ['kire-nai', [exp('食べきれない')], [verb('やり', 'やる', 'continuative'), verb('きれない', 'きれる', 'negative')]],
  [
    'teiru-baai-janai',
    [verb('浸ってる', '浸る', 'progressive'), token('場合'), exp('じゃない')],
    [verb('使っている', '使う', 'progressive'), token('場合'), prt('だ')],
  ],
  [
    'te-sumimasen',
    [verb('取り乱して', '取り乱す', 'te-form'), verb('すみません', 'すむ', 'negative', 'polite')],
    [verb('取り乱して', '取り乱す', 'te-form'), token('ください')],
  ],
  ['to-ii', [verb('休める'), token('といい')], [adj('意外'), token('といい')]],
  [
    'baai-wa',
    [token('場合'), prt('は'), verb('話す')],
    [verb('考えてる', '考える', 'progressive'), token('場合'), exp('じゃない')],
  ],
  [
    'baai-wa',
    [token('場合'), prt('に')],
    [token('そんな', 'det'), token('場合'), token('じゃなかった', 'exp', 'じゃない', 'past')],
  ],
  [
    'baai-wa',
    [token('その', 'det'), token('場合'), exp('では'), token('どう', 'adv')],
    [verb('泣いてる', '泣く', 'progressive'), token('場合'), exp('では'), adj('ない')],
  ],
  [
    'baai-wa',
    [token('その', 'det'), token('場合')],
    [verb('迷ってる', '迷う', 'progressive'), token('場合'), prt('か'), prt('よ')],
  ],
];

describe('new grammar filters', () => {
  it.each(cases)('%s distinguishes lookalikes (#%#)', (slug, positive, negative) => {
    expect(matches(slug, positive)).toBe(true);
    expect(matches(slug, negative)).toBe(false);
  });

  it('keeps 場合は off ている場合じゃない after the baai-wa fix', () => {
    const noTime = [verb('言ってる', '言う', 'progressive'), token('場合'), exp('じゃない')];
    expect(matches('teiru-baai-janai', noTime)).toBe(true);
    expect(matches('baai-wa', noTime)).toBe(false);
    expect(matches('baai-wa', [token('場合'), prt('は')])).toBe(true);
  });
});
