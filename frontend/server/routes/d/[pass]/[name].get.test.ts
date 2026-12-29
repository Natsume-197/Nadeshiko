import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { json } from 'node:stream/consumers';
import { createApp, createRouter, toNodeListener } from 'h3';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import handler from './[name].get';

/** The API, which has one picture, and everything it is asked. */
const asked: unknown[] = [];
const api = createServer(async (req, res) => {
  const question = (await json(req)) as { name: string };
  asked.push(question);
  if (question.name !== 'cat.jpg') return void res.writeHead(404).end('{"detail":"private"}');
  res.writeHead(200, { 'x-file-type': 'image/jpeg', 'content-length': 7, etag: '"cat"' }).end('picture');
});
let site: Server;

const listen = (server: Server) =>
  new Promise<Server>((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
const portOf = (server: Server) => (server.address() as AddressInfo).port;

beforeAll(async () => {
  await listen(api);
  const config = { backendInternalUrl: `http://127.0.0.1:${portOf(api)}`, internalProxySecret: 'between servers' };
  vi.stubGlobal('useRuntimeConfig', () => config);
  const router = createRouter().get('/d/:pass/:name', handler);
  site = await listen(createServer(toNodeListener(createApp().use(router))));
});
afterAll(() => {
  vi.unstubAllGlobals();
  site.close();
  api.close();
});
beforeEach(() => void asked.splice(0));

function ask(path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status?: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    request({ port: portOf(site), host: '127.0.0.1', path, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    })
      .on('error', reject)
      .end();
  });
}

test('what a card brought is given to whoever has the pass, and is nothing but a picture or a sound', async () => {
  const { status, headers, body } = await ask('/d/own.v1.pass_-/cat.jpg', { 'sec-fetch-dest': 'image' });
  expect([status, body]).toEqual([200, 'picture']);
  expect(asked).toEqual([{ pass: 'own.v1.pass_-', name: 'cat.jpg' }]);
  expect(headers).toMatchObject({
    'content-type': 'image/jpeg',
    'content-disposition': 'attachment',
    'cache-control': 'private, max-age=3600',
    'content-security-policy': "default-src 'none'; sandbox",
    'cross-origin-resource-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex',
  });
});

test.each([
  // Those have their own host, away from the site.
  ['a file of a synced deck', '/d/1a.2b.pass/cat.jpg', 'image', 404, 0],
  ['a page', '/d/own.v1.pass/cat.jpg', 'document', 403, 0],
  ['one that is not there', '/d/own.v1.pass/dog.jpg', 'image', 404, 1],
])('nothing is given of %s', async (_, path, dest, status, questions) => {
  const answer = await ask(path, { 'sec-fetch-dest': dest });
  expect(answer).toMatchObject({ status, body: '' });
  expect(answer.headers).toMatchObject({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
  expect(asked).toHaveLength(questions);
});
