// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { stubCaches } from '../../test/browser-caches';

const SITE = 'https://nadeshiko.co';
const PAGE = { build: '/_nuxt/new/', files: ['/_nuxt/new/entry.js'], texts: { es: '/_i18n/1/es/messages.json' } };
const HTML =
  '<!DOCTYPE html><html class="dark"><head><link nonce="n" rel="stylesheet" href="https://fonts.example/a.css">' +
  '<link rel="prefetch" as="script" crossorigin href="/_nuxt/new/admin.js">' +
  '<link rel="stylesheet" href="/_nuxt/new/a.css"></head><body></body></html>';

let stores: ReturnType<typeof stubCaches>;
/** What the server says for each address. */
let server: (path: string, request: { headers?: Record<string, string> }) => Promise<Response>;
let on: Record<string, (event: object) => void>;
const start = () => {
  on = {};
  const source = readFileSync(join(import.meta.dirname, 'worker.js'), 'utf8');
  const self = {
    location: new URL(`${SITE}/study-sw.js`),
    registration: { scope: `${SITE}/es/study`, navigationPreload: { enable: vi.fn() } },
    addEventListener: (name: string, run: (event: object) => void) => {
      on[name] = run;
    },
  };
  new Function('self', source.replace('= PAGE;', `= ${JSON.stringify(PAGE)};`))(self);
};
const happen = async (name: string) => {
  let work: Promise<unknown> = Promise.resolve();
  on[name]?.({
    waitUntil: (promise: Promise<unknown>) => {
      work = promise;
    },
  });
  await work;
};
/** What the reader gets, or undefined when the browser goes on by itself. `preloadResponse` is what it asked for while
 * the worker woke up. */
const open = async (path: string, preloadResponse?: Promise<unknown>, more = {}): Promise<Response | undefined> => {
  let answer: Promise<Response> | undefined;
  const request = { method: 'GET', mode: 'navigate', url: SITE + path, ...more };
  on.fetch?.({
    request,
    preloadResponse,
    respondWith: (response: Promise<Response>) => {
      answer = response;
    },
  });
  return answer;
};
const pageCaches = () => [...stores.keys()].filter((name) => name.startsWith('nd-study-page'));

beforeEach(async () => {
  stores = stubCaches();
  server = async (path) => new Response(path.endsWith('review') ? HTML : `file ${path}`);
  vi.stubGlobal('fetch', async (request: string | { url: string }, options = {}) =>
    server((typeof request === 'string' ? request : request.url).replace(SITE, ''), options),
  );
  start();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('keeps the page of this build and its files, with nothing of another site or page in it', async () => {
  const asked = vi.fn();
  server = async (path, options) => {
    asked(path, options.headers);
    return new Response(path.endsWith('review') ? HTML : path);
  };
  await happen('install');
  const kept = await stores.get('nd-study-page:es:/_nuxt/new/')?.match('/es/study/review');
  const html = await kept?.text();
  expect(html).toContain('/_nuxt/new/a.css');
  expect(html).not.toMatch(/fonts\.example|admin/);
  expect(asked).toHaveBeenCalledWith('/es/study/review', { 'x-nd-study-page': '1' });
  expect(await (await open('/_nuxt/new/entry.js', undefined, { mode: 'cors' }))?.text()).toBe('/_nuxt/new/entry.js');
});

test('does not take the page of another build, which a deploy half way can give', async () => {
  server = async () => new Response(HTML.replaceAll('/new/', '/old/'));
  await expect(happen('install')).rejects.toThrow('Not the page of this build');
});

test('takes the place of the build before it, in its own language', async () => {
  for (const name of ['nd-study-page:es:/_nuxt/old/', 'nd-study-page:en:/_nuxt/old/', 'nd-study:7']) {
    await caches.open(name);
  }
  await happen('install');
  await happen('activate');
  expect(pageCaches().sort()).toEqual(['nd-study-page:en:/_nuxt/old/', 'nd-study-page:es:/_nuxt/new/']);
  expect(stores.has('nd-study:7')).toBe(true);
});

test('leaves everything to the server while it answers, also when it sends the reader elsewhere', async () => {
  await happen('install');
  server = async () => new Response('from the server');
  expect(await (await open('/es/study'))?.text()).toBe('from the server');
  // What the browser gives for a redirect: it has no status of its own.
  const elsewhere = { type: 'opaqueredirect', status: 0 };
  expect(await open('/es/study', Promise.resolve(elsewhere))).toBe(elsewhere);
  expect(await open('/es/search/cat', undefined, { mode: 'cors' })).toBeUndefined();
  expect(await open('/v1/user/study/reviews', undefined, { method: 'POST', mode: 'cors' })).toBeUndefined();
});

test.each([
  ['cannot be reached', async () => Promise.reject(new TypeError('Failed to fetch'))],
  ['cannot be reached, as Firefox says it', async () => Response.error()],
  ['is being updated', async () => new Response('', { status: 502 })],
])('opens the kept page with the colours of the reader when the server %s', async (_, answer) => {
  await happen('install');
  server = answer;
  await (await caches.open('nd-study:7')).put('/nd-study-look', new Response('<html class="dark" data-theme="light">'));
  for (const path of ['/es/study', '/es/study/review']) {
    expect(await (await open(path))?.text()).toContain('<html data-kept class="dark" data-theme="light"><head>');
  }
  const other = await open('/es/study/stats');
  expect([other?.status, other?.headers.get('location')]).toEqual([302, expect.stringMatching(/\/es\/study$/)]);
});

test('and after four seconds of a server that says nothing', async () => {
  await happen('install');
  vi.useFakeTimers();
  server = () => new Promise(() => {});
  const page = open('/es/study/review');
  await vi.advanceTimersByTimeAsync(4_000);
  expect(await (await page)?.text()).toContain('<html data-kept class="dark">');
});
