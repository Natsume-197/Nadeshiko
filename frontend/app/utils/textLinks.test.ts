import { describe, expect, test } from 'vitest';
import { linkParts } from './textLinks';

/** The addresses found, once it is sure that no letter of the text is lost. */
function linksIn(text: string): string[] {
  const parts = linkParts(text);
  expect(parts.map((part) => part.text).join('')).toBe(text);
  return parts.flatMap(({ href }) => href ?? []);
}

describe('the addresses in a text', () => {
  test('go apart from the rest, which stays as it is', () => {
    expect(linkParts('See this video (https://example.com/watch?v=1&t=2) for more.')).toEqual([
      { text: 'See this video (' },
      { text: 'https://example.com/watch?v=1&t=2', href: 'https://example.com/watch?v=1&t=2' },
      { text: ') for more.' },
    ]);
    expect(linkParts('Can also be read わたくし.')).toEqual([{ text: 'Can also be read わたくし.' }]);
    expect(linkParts('')).toEqual([]);
  });

  test('do not take what is written around them, and keep the parentheses of their own', () => {
    expect(linksIn('https://a.test/x, https://b.test/y.\nhttp://c.test')).toEqual([
      'https://a.test/x',
      'https://b.test/y',
      'http://c.test',
    ]);
    expect(linksIn('(https://en.test/wiki/Mora_(linguistics))')).toEqual(['https://en.test/wiki/Mora_(linguistics)']);
    expect(linksIn('「https://a.test/日本」を見て')).toEqual(['https://a.test/日本']);
  });

  test('are only those of pages', () => {
    expect(linksIn('javascript:alert(1) ftp://a.test file:///x https:// "https://a.test/"onclick="x"')).toEqual([
      'https://a.test/',
    ]);
  });
});
