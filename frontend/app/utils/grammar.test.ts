import { describe, expect, it } from 'vitest';
import { buildGrammarLevelPath, buildGrammarPath, grammarHighlight, sentenceResult } from './grammar';

describe('grammar utils', () => {
  it('builds a lesson path from its Japanese name', () => {
    expect(buildGrammarPath('です')).toBe(`/grammar/${encodeURIComponent('です')}`);
  });

  it('builds a level path, N5 bare', () => {
    expect(buildGrammarLevelPath('N5')).toBe('/grammar');
    expect(buildGrammarLevelPath('N4')).toBe('/grammar/n4');
  });

  it('highlights the matched span and escapes the rest', () => {
    expect(grammarHighlight('<a>食べてもいい', 5, 9)).toBe('&lt;a&gt;食べ<em>てもいい</em>');
  });

  it('turns a lesson sentence into a search result with its media', () => {
    const media = { m1: { publicId: 'm1' } } as never;
    const sentence = { b: 0, e: 2, segment: { mediaPublicId: 'm1', textJa: { content: 'です' } } } as never;

    const result = sentenceResult(sentence, media);

    expect(result.segment.textJa.highlight).toBe('<em>です</em>');
    expect(result.media).toEqual({ publicId: 'm1' });
    expect(result.blobAudio).toBeNull();
  });
});
