import { mkdir, mkdtemp, readdir, readlink, rm, truncate, writeFile } from 'node:fs/promises';
import { createServer, request, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { json } from 'node:stream/consumers';
import { createApp, eventHandler, toNodeListener } from 'h3';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { CARD_TEMPLATE_IDS, cardTemplatePath } from '#shared/utils/cardTemplates';
import { cardHostHandler } from './cardHost';
import { comesFromACard } from './cardHostGuard';

const error = vi.hoisted(() => vi.fn());
/** What h3 is told of, which the site reports. */
const problem = vi.fn();
vi.mock('~~/server/utils/logger', () => ({ logger: { error } }));

const ORIGIN = 'https://cards.test';
const KIKU = cardTemplatePath('kiku');
let folder: string;
let server: Server;

/** Plays the API, which has the files of the readers' decks. */
let decks: Server;
/** What it was asked, and how many files it has not finished sending. */
const questions: Array<{ body: unknown; headers: IncomingHttpHeaders; path?: string }> = [];
let sending = 0;

function listenDecks(): Promise<Server> {
  const PNG = { 'x-file-type': 'image/png', 'content-type': 'application/octet-stream', etag: '"v1"' };
  const answers: Record<string, (res: ServerResponse) => unknown> = {
    '猫 1.png': (res) => res.writeHead(200, { ...PNG, 'content-length': 7 }).end('picture'),
    part: (res) => res.writeHead(206, { ...PNG, 'content-range': 'bytes 1-2/7', 'content-length': 2 }).end('ic'),
    'past the end': (res) => res.writeHead(416, { ...PNG, 'content-range': 'bytes */7' }).end(),
    same: (res) => res.writeHead(304, PNG).end(),
    'ours.mp3': (res) =>
      res.writeHead(302, { location: 'https://cdn.nadeshiko.co/a.mp3', 'content-length': 11 }).end('Redirecting'),
    fails: (res) => res.writeHead(500, { 'content-type': 'application/json' }).end('{"detail":"private"}'),
    'stops halfway': (res) => {
      res.writeHead(200, { ...PNG, 'content-length': 900_000 }).write('x'.repeat(1_000));
      setTimeout(() => res.destroy(), 50);
    },
    endless: (res) => {
      sending += 1;
      res.once('close', () => (sending -= 1)).writeHead(200, PNG);
      Readable.from(Array.from({ length: 2_000 }, () => Buffer.alloc(64 * 1024))).pipe(res);
    },
    'never begins': (res) => {
      sending += 1;
      res.once('close', () => (sending -= 1));
    },
  };
  return new Promise((resolve) => {
    const listening = createServer(async (req, res) => {
      const body = (await json(req)) as { name: string };
      questions.push({ body, headers: req.headers, path: req.url });
      (answers[body.name] ?? ((missing: ServerResponse) => missing.writeHead(404).end('{}')))(res);
    }).listen(0, '127.0.0.1', () => resolve(listening));
  });
}

function listen(cards: string, backendInternalUrl = 'http://127.0.0.1:1'): Promise<Server> {
  const app = createApp({ onError: problem });
  // Somebody who is gone by the time their request is looked at.
  app.use(eventHandler((event) => void (event.path.endsWith('?gone') && event.node.res.destroy())));
  app.use(cardHostHandler(new URL(ORIGIN), cards, { backendInternalUrl, internalProxySecret: 'between servers' }));
  app.use(eventHandler((event) => (comesFromACard(event, ORIGIN) ? 'refused' : 'the site')));
  return new Promise((resolve) => {
    const listening = createServer(toNodeListener(app)).listen(0, '127.0.0.1', () => resolve(listening));
  });
}

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}
function ask(path: string, headers: Record<string, string> = {}, method = 'GET', to = server): Promise<Answer> {
  const { port } = to.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const asked = request(
      { port, host: '127.0.0.1', path, method, headers: { host: 'cards.test', ...headers } },
      (res) => {
        let body = '';
        res.setEncoding('utf8').on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body })).on('error', reject);
      },
    );
    asked.on('error', reject).end();
  });
}

/** Asks for a file and hangs up as soon as it starts to arrive. */
function hangUp(path: string): Promise<void> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve) => {
    const asked = request({ port, host: '127.0.0.1', path, headers: { host: 'cards.test' } }, (res) => {
      res.once('data', () => asked.destroy());
    });
    asked.on('error', () => {});
    asked.once('close', resolve).end();
  });
}

/** The card files this process has open, as Linux tells it. */
async function openFiles(): Promise<string[]> {
  const open = await readdir('/proc/self/fd');
  const paths = await Promise.all(open.map((fd) => readlink(`/proc/self/fd/${fd}`).catch(() => '')));
  return paths.filter((path) => path.startsWith(folder));
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'cards-'));
  await mkdir(join(folder, 'page'));
  await writeFile(
    join(folder, 'page', 'card.html'),
    '<head><script src="card.js"></script><script src="occlusion.js"></script><link rel="stylesheet" href="anki.css" /></head>',
  );
  // `$&` would paste the match back in if the page were put together with a plain replace.
  await writeFile(join(folder, 'page', 'card.js'), 'draw("$&")');
  await writeFile(join(folder, 'page', 'occlusion.js'), 'cover()');
  await writeFile(join(folder, 'page', 'anki.css'), 'body{}');
  for (const id of CARD_TEMPLATE_IDS) {
    const files = join(folder, 'files', cardTemplatePath(id));
    await mkdir(files, { recursive: true });
    await writeFile(join(files, 'site.json'), `{"name":"${id}"}`);
    await writeFile(join(files, 'site.css'), '');
    await writeFile(join(files, `_${id}.js`), 'run()');
  }
  await writeFile(join(folder, 'files', cardTemplatePath('kiku'), '_kiku_db.tar'), '0123456789');
  // More than a connection holds on its way, so that hanging up leaves some of it unread. It takes no room on the disk.
  const font = join(folder, 'files', cardTemplatePath('senren'), '_font.ttf');
  await writeFile(font, '');
  await truncate(font, 64 * 1024 * 1024);
  await writeFile(join(folder, 'secret.txt'), 'keys');
  decks = await listenDecks();
  server = await listen(folder, `http://127.0.0.1:${(decks.address() as AddressInfo).port}`);
});
afterAll(async () => {
  server.close();
  decks.close();
  await rm(folder, { recursive: true });
});

describe('the card host', () => {
  test('leaves every other host to the site', async () => {
    expect((await ask(`${KIKU}card.html`, { host: 'nadeshiko.test' })).body).toBe('the site');
  });

  test('serves the page of each template in one piece', async () => {
    const { status, headers, body } = await ask(`${cardTemplatePath('lapis')}card.html`);
    expect(status).toBe(200);
    expect(headers['content-type']).toBe('text/html; charset=utf-8');
    expect(headers['cache-control']).toBe('no-cache');
    expect(body).toBe('<head><script>draw("$&")</script><script>cover()</script><style>body{}</style></head>');
  });

  test('takes the origin away from everything it serves, and lets it call nobody else', async () => {
    for (const path of [`${KIKU}card.html`, `${KIKU}_kiku.js`, '/nothing', '/robots.txt']) {
      const { headers } = await ask(path);
      const policy = String(headers['content-security-policy']).split('; ');
      expect(policy).toContain('sandbox allow-scripts');
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain(`connect-src ${ORIGIN}`);
      expect(policy).toContain("form-action 'none'");
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['x-robots-tag']).toBe('noindex');
      expect(headers['set-cookie']).toBeUndefined();
    }
  });

  test('a template’s files can be kept for good, since a new version has a new address', async () => {
    const { headers, body } = await ask(`${KIKU}site.json`);
    expect(body).toBe('{"name":"kiku"}');
    expect(headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(headers['access-control-allow-origin']).toBe('*');
    // An empty file is still an answer.
    expect(await ask(`${KIKU}site.css`)).toMatchObject({ status: 200, body: '' });
  });

  test('a file a template looks for at the root, where Anki keeps them all, is sent on to its place', async () => {
    const { status, headers } = await ask('/_kiku.js?t=1');
    expect([status, headers.location]).toEqual([302, `${KIKU}_kiku.js`]);
    expect((await ask('/_kiku_config.json')).status).toBe(404);
  });

  test('gives a piece of a file, the only way Kiku reads its archive', async () => {
    const part = await ask(`${KIKU}_kiku_db.tar`, { range: 'bytes=2-4' });
    expect([part.status, part.headers['content-range'], part.body]).toEqual([206, 'bytes 2-4/10', '234']);
    expect((await ask(`${KIKU}_kiku_db.tar`, { range: 'bytes=8-99' })).body).toBe('89');
    expect((await ask(`${KIKU}_kiku_db.tar`, { range: 'bytes=10-12' })).status).toBe(416);
  });

  test.skipIf(process.platform !== 'linux').each(['', '?gone'])(
    'closes a file when whoever asked for it hangs up (%s)',
    async (when) => {
      await Promise.all(Array.from({ length: 5 }, () => hangUp(`${cardTemplatePath('senren')}_font.ttf${when}`)));
      // A moment for the file to have been opened at all.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await vi.waitFor(async () => expect(await openFiles()).toEqual([]));
    },
  );

  test.each([
    '/secret.txt',
    '/t/../../secret.txt',
    '/t/kiku/../../../secret.txt',
    '/t/kiku/%2e%2e/%2e%2e/%2e%2e/secret.txt',
    KIKU.slice(0, -1),
    KIKU,
    '/page/card.js',
    '/v1/user/study',
    '/',
  ])('answers nothing else: %s', async (path) => {
    expect(await ask(path)).toMatchObject({ status: 404, body: '' });
  });

  test('is read-only, and keeps crawlers out', async () => {
    expect((await ask(`${KIKU}site.json`, {}, 'POST')).status).toBe(405);
    expect((await ask(`${KIKU}site.json`, {}, 'OPTIONS')).status).toBe(204);
    expect(await ask(`${KIKU}site.json`, {}, 'HEAD')).toMatchObject({ status: 200, body: '' });
    expect((await ask('/robots.txt')).body).toBe('User-agent: *\nDisallow: /\n');
  });

  test('without its files it stays closed and says why once', async () => {
    const empty = await listen(join(folder, 'nowhere'));
    expect((await ask(`${KIKU}card.html`, {}, 'GET', empty)).status).toBe(503);
    expect((await ask(`${KIKU}card.html`, {}, 'GET', empty)).status).toBe(503);
    expect((await ask('/', { host: 'nadeshiko.test' }, 'GET', empty)).body).toBe('the site');
    expect(error).toHaveBeenCalledTimes(1);
    empty.close();
  });
});

describe('the deck of a reader', () => {
  const deck = (name: string) => `/d/1a.2b.pass_-/${encodeURIComponent(name)}`;

  test('is drawn by the same page, which has nothing to add to it', async () => {
    const page = await ask('/d/1a.2b.pass_-/card.html');
    expect(page).toMatchObject({ status: 200, body: (await ask(`${KIKU}card.html`)).body });
    expect(page.headers['content-security-policy']).toMatch(/^sandbox allow-scripts;/);
    expect(await ask('/d/1a.2b.pass_-/site.css')).toMatchObject({ status: 200, body: '' });
    expect(questions).toEqual([]);
  });

  test('has its files here, which the API gives to whoever has the pass', async () => {
    const { status, headers, body } = await ask(deck('猫 1.png'), { range: 'bytes=0-', cookie: 'session=reader' });
    expect([status, body]).toEqual([200, 'picture']);
    expect(headers).toMatchObject({
      'content-type': 'image/png',
      'content-length': '7',
      'content-disposition': 'attachment',
      'cache-control': 'private, max-age=3600',
      'access-control-allow-origin': '*',
      'content-security-policy': expect.stringMatching(/^sandbox allow-scripts;/),
      'x-content-type-options': 'nosniff',
      etag: '"v1"',
    });
    const [question] = questions.splice(0);
    expect(question).toMatchObject({
      path: '/internal/anki/file',
      body: { pass: '1a.2b.pass_-', name: '猫 1.png' },
      headers: { range: 'bytes=0-', 'x-internal-proxy-auth': 'between servers' },
    });
    expect(question?.headers.cookie).toBeUndefined();
  });

  test('takes any name that Anki does', async () => {
    const names = ['what?.png', '100%.png', 'a%3Fb.png', 'a&b=c+d.png', '#1.png'];
    questions.length = 0;
    for (const name of names) await ask(deck(name));
    expect(questions.splice(0).map(({ body }) => body)).toMatchObject(names.map((name) => ({ name })));
  });

  test('reads a name with a loose percent sign as Anki does', async () => {
    questions.length = 0;
    for (const name of ['100%.png', 'x%zz%41.png']) await ask(`/d/1a.2b.pass_-/${name}`);
    expect(questions.splice(0).map(({ body }) => body)).toMatchObject([{ name: '100%.png' }, { name: 'x%zzA.png' }]);
  });

  test('gives a piece, or nothing when the browser has it', async () => {
    const part = await ask(deck('part'), { range: 'bytes=1-2' });
    expect([part.status, part.headers['content-range'], part.body]).toEqual([206, 'bytes 1-2/7', 'ic']);
    const past = await ask(deck('past the end'), { range: 'bytes=9-' });
    expect([past.status, past.headers['content-range'], past.body]).toEqual([416, 'bytes */7', '']);
    expect(await ask(deck('same'), { 'if-none-match': '"v1"' })).toMatchObject({ status: 304, body: '' });
    expect(await ask(deck('猫 1.png'), {}, 'HEAD')).toMatchObject({ status: 200, body: '' });
  });

  test('sends on to where everybody’s are for the sound of a scene', async () => {
    const { status, headers, body } = await ask(deck('ours.mp3'));
    expect([status, headers.location, body]).toEqual([302, 'https://cdn.nadeshiko.co/a.mp3', '']);
    // It would keep the browser waiting for them.
    expect(headers['content-length'] ?? '0').toBe('0');
  });

  test.each(['document', 'iframe', 'frame', 'object', 'embed', 'fencedframe'])(
    'cannot put a page of its own on this host: %s',
    async (kind) => {
      questions.length = 0;
      expect(await ask(deck('猫 1.png'), { 'sec-fetch-dest': kind })).toMatchObject({ status: 403, body: '' });
      expect(questions).toEqual([]);
    },
  );

  test.each([
    ['one that is not there', deck('nothing.png'), 404],
    ['one with a broken name', '/d/1a.2b.pass_-/%E0%A4%A', 404],
    ['a folder', '/d/1a.2b.pass_-/a/b.png', 404],
    ['the deck itself', '/d/1a.2b.pass_-/', 404],
    ['one that the API fails to give', deck('fails'), 502],
  ])('says little of %s', async (_, path, status) => {
    const answer = await ask(path);
    expect(answer).toMatchObject({ status, body: '' });
    expect(answer.headers['cache-control']).toBe('no-store');
  });

  test('says so when the API is away', async () => {
    const alone = await listen(folder);
    expect((await ask(deck('猫 1.png'), {}, 'GET', alone)).status).toBe(502);
    alone.close();
  });

  test('lets go of a file when the browser does, begun or not, and of the browser when the file breaks off', async () => {
    problem.mockClear();
    await Promise.all(Array.from({ length: 3 }, () => hangUp(deck('endless'))));
    const { port } = server.address() as AddressInfo;
    const waiting = request({ port, path: deck('never begins'), headers: { host: 'cards.test' } });
    waiting.on('error', () => {}).end();
    await vi.waitFor(() => expect(sending).toBe(1));
    waiting.destroy();
    await vi.waitFor(() => expect(sending).toBe(0));
    await expect(ask(deck('stops halfway'))).rejects.toThrow('aborted');
    expect(problem).not.toHaveBeenCalled();
  });
});

describe('the site’s data', () => {
  const visit = async (path: string, headers: Record<string, string>) =>
    (await ask(path, { host: 'nadeshiko.test', ...headers })).body;

  test.each([
    ['a card, by its host', { origin: ORIGIN }],
    ['a card, which has no origin', { origin: 'null', 'sec-fetch-site': 'cross-site' }],
    ['a page without an origin in an old browser', { origin: 'null' }],
    [
      'a frame that went there by itself',
      { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' },
    ],
    [
      'a page that shows it inside itself',
      { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'object' },
    ],
    ['a picture asked for by another host of ours', { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' }],
  ])('is refused to %s', async (_, headers) => {
    expect(await visit('/v1/user/study', headers)).toBe('refused');
    expect(await visit('/api/home/recent-media', headers)).toBe('refused');
  });

  test.each([
    ['the site’s own pages', { origin: 'https://nadeshiko.test', 'sec-fetch-site': 'same-origin' }],
    ['our own page that hides where it is', { origin: 'null', 'sec-fetch-site': 'same-origin' }],
    ['Google, sending a reader back signed in', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }],
    [
      'a link on another host of ours',
      { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
    ],
    ['a program', {}],
  ])('is open to %s', async (_, headers) => {
    expect(await visit('/v1/auth/callback/google', headers as Record<string, string>)).toBe('the site');
  });

  test('the pages themselves are not affected', async () => {
    expect(await visit('/en/v1', { origin: 'null' })).toBe('the site');
  });
});
