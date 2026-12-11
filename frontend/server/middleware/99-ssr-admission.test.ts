import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * The render admission gate, driven through the real handler with h3's globals
 * stubbed, the way search-redirect.test.ts drives its middleware.
 *
 * The property under test is the one that decides whether a flood takes the
 * site down: past the cap the middleware ends the request itself, cheaply,
 * with a 503 the client can act on -- and it gives the slot back whether the
 * response finished or the client hung up.
 */
process.env.NUXT_SSR_MAX_INFLIGHT = '2';

type FakeEvent = {
  method: string;
  url: URL;
  headers: Record<string, string>;
  context: Record<string, unknown>;
  status?: number;
  responseHeaders: Record<string, string>;
  node: { req: { headers: Record<string, string> }; res: EventEmitter };
};

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn);
vi.stubGlobal('getRequestURL', (event: FakeEvent) => event.url);
vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.headers[name.toLowerCase()]);
vi.stubGlobal('setResponseStatus', (event: FakeEvent, status: number) => {
  event.status = status;
});
vi.stubGlobal('setResponseHeader', (event: FakeEvent, name: string, value: string) => {
  event.responseHeaders[name.toLowerCase()] = value;
});

const handler = (await import('./99-ssr-admission')).default as (event: FakeEvent) => unknown;

function makeEvent(path: string, method = 'GET', headers: Record<string, string> = {}): FakeEvent {
  const normalizedHeaders = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    method,
    url: new URL(`https://nadeshiko.co${path}`),
    headers: normalizedHeaders,
    context: {},
    responseHeaders: {},
    node: { req: { headers: normalizedHeaders }, res: new EventEmitter() },
  };
}

/** Admits a render and returns the event, whose response is still open. */
function admit(path = '/en/search/word'): FakeEvent {
  const event = makeEvent(path);
  expect(handler(event)).toBeUndefined();
  return event;
}

describe('99-ssr-admission', () => {
  test('does not take a slot after a disconnect in earlier middleware', () => {
    const disconnected = makeEvent('/en/search/word');
    Object.assign(disconnected.node.res, { destroyed: true });
    expect(handler(disconnected)).toBe('');
    const first = admit();
    const second = admit();
    first.node.res.emit('close');
    second.node.res.emit('close');
  });
  beforeEach(() => {
    // Whatever the previous test left in flight is released by ending its
    // responses; the gate is module state, so this is the only way to reset it.
  });

  test('refuses the render past the cap with a 503 the client can act on', () => {
    const first = admit();
    const second = admit();

    const refused = makeEvent('/en/search/another');
    const body = handler(refused);
    expect(refused.status).toBe(503);
    expect(refused.responseHeaders['retry-after']).toBe('2');
    expect(refused.responseHeaders['cache-control']).toBe('no-store');
    expect(refused.responseHeaders['x-nd-admission']).toBe('refused');
    expect(typeof body).toBe('string');

    first.node.res.emit('finish');
    first.node.res.emit('close');
    second.node.res.emit('close');
  });

  test('a finished response gives its slot back', () => {
    const first = admit();
    const second = admit();
    first.node.res.emit('finish');
    first.node.res.emit('close');

    const third = makeEvent('/en/search/third');
    expect(handler(third)).toBeUndefined();
    expect(third.status).toBeUndefined();

    second.node.res.emit('close');
    third.node.res.emit('close');
  });

  test('a client that hangs up gives its slot back too', () => {
    const aborted = admit();
    const second = admit();
    aborted.node.res.emit('close');

    const next = makeEvent('/en/search/next');
    expect(handler(next)).toBeUndefined();

    second.node.res.emit('close');
    next.node.res.emit('close');
  });

  test('counts HEAD with GET, since Nitro renders the page for both', () => {
    const first = admit();
    const head = makeEvent('/en/search/word', 'HEAD');
    expect(handler(head)).toBeUndefined();

    const refused = makeEvent('/en/sentence/abc');
    handler(refused);
    expect(refused.status).toBe(503);

    first.node.res.emit('close');
    head.node.res.emit('close');
  });

  test.each(['/v1/search/stats', '/api/announcement', '/_nuxt/entry.js', '/up', '/sitemap.xml'])(
    'never gates %s, which is not a render',
    (path) => {
      const first = admit();
      const second = admit();

      const passthrough = makeEvent(path);
      expect(handler(passthrough)).toBeUndefined();
      expect(passthrough.status).toBeUndefined();

      first.node.res.emit('close');
      second.node.res.emit('close');
    },
  );

  test('does not gate writes: a POST is never a page render', () => {
    const first = admit();
    const second = admit();

    const post = makeEvent('/en/search/word', 'POST');
    expect(handler(post)).toBeUndefined();
    expect(post.status).toBeUndefined();

    first.node.res.emit('close');
    second.node.res.emit('close');
  });

  test('throttles bulk crawlers with 429 past the bot cap while keeping a slot open for readers', () => {
    // With NUXT_SSR_MAX_INFLIGHT=2, botMax resolves to 1.
    const bingFirst = makeEvent('/en/sentence/abc', 'GET', {
      'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    });
    expect(handler(bingFirst)).toBeUndefined();

    const bingSecond = makeEvent('/en/sentence/def', 'GET', {
      'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    });
    const body = handler(bingSecond);
    expect(bingSecond.status).toBe(429);
    expect(bingSecond.responseHeaders['retry-after']).toBe('5');
    expect(bingSecond.responseHeaders['cache-control']).toBe('no-store');
    expect(bingSecond.responseHeaders['x-nd-admission']).toBe('bot-throttled');
    expect(typeof body).toBe('string');

    // A human reader still gets the reserved second slot.
    const reader = makeEvent('/en/search/word', 'GET', {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150.0.0.0 Safari/537.36',
    });
    expect(handler(reader)).toBeUndefined();
    expect(reader.status).toBeUndefined();

    bingFirst.node.res.emit('close');
    reader.node.res.emit('close');
  });

  test.each([
    ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
    ['OAI-SearchBot', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.4'],
    ['ChatGPT-User', 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0'],
    ['Discordbot', 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'],
  ])('keeps %s in the priority lane even when the bot cap is full', (_label, userAgent) => {
    const bulkBot = makeEvent('/en/sentence/abc', 'GET', {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Applebot/0.1',
    });
    expect(handler(bulkBot)).toBeUndefined();

    const priorityBot = makeEvent('/en/sentence/xyz', 'GET', { 'user-agent': userAgent });
    expect(handler(priorityBot)).toBeUndefined();
    expect(priorityBot.status).toBeUndefined();

    bulkBot.node.res.emit('close');
    priorityBot.node.res.emit('close');
  });
});
