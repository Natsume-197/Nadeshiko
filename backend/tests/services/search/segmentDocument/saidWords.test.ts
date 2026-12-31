import { describe, expect, it } from 'vitest';
import type { SlimToken } from '@app/models/Segment';
import { withSaidWords } from '@app/services/search/segmentDocument/saidWords';
import {
  attributeToken,
  buildCompactWordAttributionLookup,
  extractSegmentWordIds,
  tokenAttributionCacheKey,
} from '@app/services/search/segmentDocument/wordAttribution';

const SPARROW = 1373560;
const BUCKWHEAT = 1591900;
const BESIDE = 1590440;

const noun = (s: string, b: number): SlimToken => ({ s, d: s, r: '', b, e: b + s.length, p: '名詞', pt: 'noun' });
const word = (id: number) => ({ id, common: true, jlpt: null, per_million: null });
const form = (word_id: number, text: string, kana: boolean) => ({
  word_id,
  text,
  kana,
  common: true,
  tags: [],
  active: true,
});
const lookup = buildCompactWordAttributionLookup(
  [word(SPARROW), word(BUCKWHEAT), word(BESIDE)],
  [
    form(SPARROW, '雀', false),
    form(SPARROW, 'すずめ', true),
    form(BUCKWHEAT, '蕎麦', false),
    form(BUCKWHEAT, 'そば', true),
    form(BESIDE, '側', false),
    form(BESIDE, 'そば', true),
  ],
  [SPARROW, BUCKWHEAT, BESIDE].map((word_id) => ({ word_id, pos: ['n'], misc: [] })),
  [
    { key: 'すずめ', word_id: SPARROW },
    { key: 'そば', word_id: BUCKWHEAT },
    { key: 'そば', word_id: BESIDE },
  ],
);

describe('the words that a sentence was found to say', () => {
  const tokens = [noun('すずめ', 0), noun('そば', 4)];

  it('win over the spelling, and a name is no word', () => {
    expect(extractSegmentWordIds(tokens, lookup)).toEqual([SPARROW, BUCKWHEAT]);
    const said = withSaidWords(tokens, [
      { start: 0, surface: 'すずめ', wordId: null },
      { start: 4, surface: 'そば', wordId: BESIDE },
    ]);
    expect(extractSegmentWordIds(said, lookup)).toEqual([BESIDE]);
  });

  it('are left out where the parser now cuts the sentence in another way', () => {
    const said = withSaidWords(tokens, [
      { start: 0, surface: 'すず', wordId: null },
      { start: 5, surface: 'そば', wordId: BESIDE },
    ]);
    expect(said).toEqual(tokens);
  });

  it('hold for their place only, not for the same spelling elsewhere', () => {
    const [here, there] = withSaidWords(
      [noun('そば', 0), noun('そば', 5)],
      [{ start: 5, surface: 'そば', wordId: BESIDE }],
    ) as [SlimToken, SlimToken];
    expect([here, there].map((token) => attributeToken(token, lookup))).toEqual([BUCKWHEAT, BESIDE]);
    expect(tokenAttributionCacheKey(here)).not.toBe(tokenAttributionCacheKey(there));
  });

  it('do not make a word of what is not counted as one', () => {
    const particle: SlimToken = { ...noun('そば', 0), pt: 'prt' };
    expect(attributeToken({ ...particle, w: BESIDE }, lookup)).toBeNull();
  });
});
