import { describe, it, expect } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { extractGrammarWordKeys, grammarHost } from '@app/services/search/segmentDocument/grammarWords';

const token = (s: string, d: string, b: number, pt = 'verb', base?: string): SlimToken => ({
  s,
  d,
  b,
  e: b + s.length,
  r: '',
  p: pt === 'verb' ? '動詞' : '助詞',
  pt,
  ...(base ? { inflection: { labels: ['simultaneous'], base } } : {}),
});

describe('grammar attached to a word', () => {
  it('rejects the original false positive: nagara is attached to 名乗る, not わかる', () => {
    const tokens = [token('名乗りながら', '名乗る', 2, 'verb', '名乗る'), token('わからない', 'わかる', 18)];
    expect(extractGrammarWordKeys(tokens, [{ slug: 'nagara', b: 2, e: 8 }])).toEqual(['nagara:名乗る']);
  });
  it('indexes the dictionary form of the actual inflected host', () => {
    expect(
      extractGrammarWordKeys(
        [token('食べながら', '食べながら', 0, 'verb', '食べる')],
        [{ slug: 'nagara', b: 0, e: 5 }],
      ),
    ).toEqual(['nagara:食べる']);
  });
  it('keeps point-word associations separate when a sentence contains two constructions', () => {
    const tokens = [token('食べたい', '食べる', 0), token('歩きながら', '歩く', 4)];
    expect(
      extractGrammarWordKeys(tokens, [
        { slug: 'tai', b: 0, e: 4 },
        { slug: 'nagara', b: 4, e: 9 },
      ]),
    ).toEqual(['nagara:歩く', 'tai:食べる']);
  });
  it('attaches particle-only rules to their immediately preceding lexical host', () => {
    const tokens = [token('行く', '行く', 0), token('けど', 'けど', 2, 'prt')];
    expect(extractGrammarWordKeys(tokens, [{ slug: 'kedo', b: 2, e: 4 }])).toEqual(['kedo:行く']);
    expect(grammarHost([tokens[0]!, token('けど', 'けど', 3, 'prt')], { slug: 'kedo', b: 3, e: 5 })).toBeUndefined();
  });
  it('does not borrow a following verb from inside a longer construction', () => {
    expect(
      extractGrammarWordKeys(
        [token('静か', '静か', 0, 'noun'), token('に', 'に', 2, 'prt'), token('なる', 'なる', 3)],
        [{ slug: 'ni-naru', b: 0, e: 5 }],
      ),
    ).toEqual(['ni-naru:静か']);
  });
});
