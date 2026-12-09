import { beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * `/support`, `/supporters` and their locale forms go to `/plus`. Driven through the real handler.
 */
let redirects: { location: string; status: number }[] = [];
let cookie: string | undefined;

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('getRequestURL', (event: { url: URL }) => event.url);
vi.stubGlobal('getCookie', () => cookie);
vi.stubGlobal('sendRedirect', (_event: unknown, location: string, status: number) => {
  redirects.push({ location, status });
  return location;
});

const handler = (await import('./support-redirect')).default as (event: { url: URL }) => unknown;

function visit(path: string) {
  redirects = [];
  handler({ url: new URL(`https://nadeshiko.co${path}`) });
  return redirects[0] ?? null;
}

beforeEach(() => {
  redirects = [];
  cookie = undefined;
});

describe('pages it leaves alone', () => {
  test.each(['/en/plus', '/en/support/extra', '/en/supporters/extra', '/en/grammar', '/plus'])('%s', (path) => {
    expect(visit(path)).toBeNull();
  });
});

describe.each(['/support', '/supporters'])('%s', (old) => {
  test('a locale already in the path is a permanent move', () => {
    expect(visit(`/en${old}`)).toEqual({ location: '/en/plus', status: 301 });
    expect(visit(`/es${old}/`)).toEqual({ location: '/es/plus', status: 301 });
    expect(visit(`/pt-BR${old}?from=menu`)).toEqual({ location: '/pt-BR/plus?from=menu', status: 301 });
  });

  test('a bare address follows the stored locale', () => {
    expect(visit(old)).toEqual({ location: '/en/plus', status: 301 });
    cookie = 'es';
    expect(visit(`${old}?from=menu`)).toEqual({ location: '/es/plus?from=menu', status: 302 });
  });
});
