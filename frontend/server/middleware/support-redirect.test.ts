import { beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * `/support` and `/en/support` go to the supporters page. Driven through the real handler.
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
  test.each(['/en/supporters', '/en/support/extra', '/en/grammar', '/supporters'])('%s', (path) => {
    expect(visit(path)).toBeNull();
  });
});

describe('/support', () => {
  test('a locale already in the path is a permanent move', () => {
    expect(visit('/en/support')).toEqual({ location: '/en/supporters', status: 301 });
    expect(visit('/es/support/')).toEqual({ location: '/es/supporters', status: 301 });
    expect(visit('/pt-BR/support?from=menu')).toEqual({ location: '/pt-BR/supporters?from=menu', status: 301 });
  });

  test('a bare address follows the stored locale', () => {
    expect(visit('/support')).toEqual({ location: '/en/supporters', status: 301 });
    cookie = 'es';
    expect(visit('/support?from=menu')).toEqual({ location: '/es/supporters?from=menu', status: 302 });
  });
});
