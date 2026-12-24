import { describe, expect, it } from 'vitest';
import { isServerOnlyProxyRoute } from './serverOnlyProxyRoute';

describe('isServerOnlyProxyRoute', () => {
  const identify = '/v1/dictionary/identify';

  it.each([
    ['HEAD', '/v1/media/id/REFERENCE-INSIGHTS/'],
    ['GET', '/v1/media/id/grammar-insights'],
    ['HEAD', '/v1/media/id/GRAMMAR-INSIGHTS/'],
    ['GET', '/v1/media/segments/id/grammar'],
    ['GET', '/v1/dictionary/kanji/%E9%A3%9F/sentences'],
    ['HEAD', '/v1/dictionary/kanji/%E9%A3%9F/SENTENCES/'],
    ['GET', identify],
    ['get', `${identify}/`],
    ['HEAD', `${identify}//`],
    ['HEAD', '/v1/dictionary/IDENTIFY/'],
  ])('refuses the Express-equivalent %s %s spelling', (method, path) => {
    expect(isServerOnlyProxyRoute(method, path)).toBe(true);
  });

  it('does not turn a prefix or another method into a denylisted route', () => {
    expect(isServerOnlyProxyRoute('GET', `${identify}/extra`)).toBe(false);
    expect(isServerOnlyProxyRoute('POST', identify)).toBe(false);
  });
});
