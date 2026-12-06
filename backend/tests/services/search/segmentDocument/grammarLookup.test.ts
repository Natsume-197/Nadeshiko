import { describe, expect, it } from 'vitest';
import { mergeHighlightSpans, mergeSpans } from '@app/services/search/segmentDocument/grammarLookup';

describe('mergeSpans', () => {
  it('sorts, clamps, drops empty ranges, and merges overlapping or touching spans', () => {
    expect(
      mergeSpans(
        [
          { b: 5, e: 8 },
          { b: 2, e: 5 },
          { b: -3, e: 1 },
          { b: 7, e: 20 },
          { b: 4, e: 4 },
        ],
        10,
      ),
    ).toEqual([
      { b: 0, e: 1 },
      { b: 2, e: 10 },
    ]);
  });
});

describe('mergeHighlightSpans', () => {
  it('wraps grammar spans when no Elasticsearch highlight exists', () => {
    expect(mergeHighlightSpans('行かなければならない', null, [{ b: 2, e: 10 }])).toBe('行か<em>なければならない</em>');
  });

  it('unions multiple grammar spans with an existing query highlight', () => {
    expect(
      mergeHighlightSpans('食べてもいいから行く', '<em>食べ</em>てもいいから行く', [
        { b: 2, e: 6 },
        { b: 6, e: 8 },
      ]),
    ).toBe('<em>食べてもいいから</em>行く');
  });

  it('keeps disjoint query and grammar highlights separate and escapes HTML characters', () => {
    expect(mergeHighlightSpans('A<B>食べてもいい', 'A&lt;B&gt;<em>食べ</em>てもいい', [{ b: 7, e: 10 }])).toBe(
      'A&lt;B&gt;<em>食べ</em>て<em>もいい</em>',
    );
  });

  it('returns the existing highlight unchanged when no grammar spans are provided', () => {
    expect(mergeHighlightSpans('食べる', '<em>食べ</em>る', [])).toBe('<em>食べ</em>る');
    expect(mergeHighlightSpans('食べる', null, [])).toBeNull();
  });
});
