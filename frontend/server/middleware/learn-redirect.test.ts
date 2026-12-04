import { beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * The Learn lists' permanent redirects: the kanji index's old query addresses, which production's sitemap listed, and
 * the second address of each default level. Driven through the real handler, asserting the Location a visitor gets.
 */
let redirects: { location: string; status: number }[] = [];

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('getRequestURL', (event: { url: URL }) => event.url);
vi.stubGlobal('sendRedirect', (_event: unknown, location: string, status: number) => {
  redirects.push({ location, status });
  return location;
});

const handler = (await import('./learn-redirect')).default as (event: { url: URL }) => unknown;

function visit(path: string) {
  redirects = [];
  handler({ url: new URL(`https://nadeshiko.co${path}`) });
  return redirects[0] ?? null;
}
const locationOf = (path: string) => visit(path)?.location ?? null;

beforeEach(() => {
  redirects = [];
});

describe('pages it leaves alone', () => {
  test.each([
    '/en/kanji',
    '/en/kanji?q=%E9%A3%9F',
    '/en/kanji/grade/g3',
    '/en/kanji/%E9%A3%9F',
    '/en/vocabulary',
    '/en/vocabulary/n4',
    '/en/vocabulary/n4?page=2',
    '/en/vocabulary?q=taberu',
    '/en/grammar',
    '/en/grammar/n4',
    '/en/grammar/%E3%81%A7%E3%81%99',
    '/en/media',
  ])('%s', (path) => {
    expect(locationOf(path)).toBeNull();
  });
});

describe('the kanji index query addresses', () => {
  test('a grouping and group move to the path, permanently', () => {
    expect(visit('/en/kanji?by=grade&level=g3')).toEqual({ location: '/en/kanji/grade/g3', status: 301 });
    expect(locationOf('/es/kanji?by=kanken&level=kp2')).toBe('/es/kanji/kanken/kp2');
  });

  test('a grouping alone opens its first group, and JLPT N5 is the bare index', () => {
    expect(locationOf('/en/kanji?by=strokes')).toBe('/en/kanji/strokes/s1');
    expect(locationOf('/en/kanji?by=jlpt&level=n5')).toBe('/en/kanji');
    expect(locationOf('/en/kanji?by=jlpt')).toBe('/en/kanji');
    expect(locationOf('/en/kanji?level=n3')).toBe('/en/kanji/jlpt/n3');
  });

  test('an unknown grouping falls back to JLPT, and a search is kept', () => {
    expect(locationOf('/en/kanji?by=nope&level=n2')).toBe('/en/kanji/jlpt/n2');
    expect(locationOf('/en/kanji?by=grade&level=g1&q=x')).toBe('/en/kanji/grade/g1?q=x');
  });
});

describe('the default level has one address', () => {
  test.each([
    ['/en/kanji/jlpt/n5', '/en/kanji'],
    ['/en/grammar/n5', '/en/grammar'],
    ['/en/vocabulary/n5', '/en/vocabulary'],
    ['/en/vocabulary/n5?page=3', '/en/vocabulary?page=3'],
  ])('%s → %s', (from, to) => {
    expect(locationOf(from)).toBe(to);
  });
});

describe('vocabulary pages', () => {
  test.each([
    ['/en/vocabulary/n4?page=1', '/en/vocabulary/n4'],
    ['/en/vocabulary/n4?page=0', '/en/vocabulary/n4'],
    ['/en/vocabulary/n4?page=abc', '/en/vocabulary/n4'],
    ['/en/vocabulary/n4?page=02', '/en/vocabulary/n4'],
    ['/en/vocabulary?page=1&q=x', '/en/vocabulary?q=x'],
  ])('drop a page that is not 2 or more: %s', (from, to) => {
    expect(locationOf(from)).toBe(to);
  });
});
