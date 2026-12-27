import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { config } = vi.hoisted(() => ({
  config: {
    USER_DICT_R2_ENDPOINT: '',
    USER_DICT_R2_BUCKET: 'private',
    USER_DICT_R2_ACCESS_KEY_ID: 'id',
    USER_DICT_R2_SECRET_ACCESS_KEY: 'secret',
    USER_DICT_R2_PREFIX: 'user-dicts/test/',
  },
}));
vi.mock('@config/config', () => ({ config }));

import { putFile, readFile, removeFile } from '@app/services/anki/deck/store';

/** The store as it is in production, played by a server of this test: what the real client asks of it, over the network. */
const objects = new Map<string, Buffer>();
let store: Server;

beforeAll(async () => {
  store = createServer(async (req, res) => {
    const path = new URL(req.url ?? '', 'http://store').pathname;
    const body = await buffer(req);
    const found = objects.get(path);
    if (req.method === 'PUT') {
      objects.set(path, body);
      res.end();
    } else if (req.method === 'DELETE') {
      objects.delete(path);
      res.writeHead(204).end();
    } else if (found) {
      const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '') ?? [];
      const part = found.subarray(Number(start), Number(end) + 1);
      res.writeHead(206, { 'Content-Length': part.length }).end(part);
    } else {
      res.writeHead(404, { 'Content-Type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
    }
  });
  await new Promise<void>((ready) => store.listen(0, '127.0.0.1', ready));
  config.USER_DICT_R2_ENDPOINT = `http://127.0.0.1:${(store.address() as AddressInfo).port}`;
});
afterAll(() => {
  store.closeAllConnections();
  store.close();
});
beforeEach(() => objects.clear());

describe('the store of the files', () => {
  const together = Buffer.from('one.two.three');

  it('keeps each file of a request in its own place, away from the dictionaries', async () => {
    await putFile('7/a', together.subarray(0, 3));
    await putFile('7/b', together.subarray(4, 7));
    expect(Object.fromEntries(objects)).toEqual({
      '/private/user-dicts/test/anki/7/a': Buffer.from('one'),
      '/private/user-dicts/test/anki/7/b': Buffer.from('two'),
    });
  });

  it('gives the part that is asked for', async () => {
    await putFile('7/a', together);
    expect(String(await buffer(await readFile('7/a', { start: 4, end: 6 })))).toBe('two');
    expect(await buffer(await readFile('7/a', { start: 0, end: together.length - 1 }))).toEqual(together);
  });

  it('forgets a file, even one that it did not have', async () => {
    await putFile('7/a', together);
    await removeFile('7/a');
    await removeFile('7/a');
    expect(objects.size).toBe(0);
    await expect(readFile('7/a', { start: 0, end: 1 })).rejects.toThrow();
  });

  it('goes on after many readers have hung up halfway', async () => {
    const size = 8_000_000;
    await putFile('7/a', Buffer.alloc(size, 1));
    // More than the connections that its client opens at once.
    for (let i = 0; i < 60; i += 1) (await readFile('7/a', { start: 0, end: size - 1 })).destroy();
    expect(await buffer(await readFile('7/a', { start: size - 2, end: size - 1 }))).toHaveLength(2);
  });
});
