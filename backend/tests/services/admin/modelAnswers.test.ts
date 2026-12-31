import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const URL_OF_MODEL = vi.hoisted(() => 'https://someone--nadeshiko-word-model-reader-read.modal.run');
vi.mock('@config/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@config/config')>();
  const keys = { WORD_MODEL_URL: URL_OF_MODEL, WORD_MODEL_KEY: 'wk-test', WORD_MODEL_SECRET: 'ws-test' };
  return { ...actual, config: { ...actual.config, ...keys } };
});

import { askModel } from '@app/services/admin/modelAnswers';

const ITEM = { sid: 7, m: 49, b: 0, s: 'すごく', id: 1, opts: [1, 2], ja: '【すごく】いい', en: 'Great', who: [] };
const ask = () => askModel('v1', { items: [ITEM], dictionary: [] });
const answers = (version: string) => Response.json({ version, answers: [[0, 1]] });
const moved = (to: string) => new Response(null, { status: 303, headers: { location: to } });

const get = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal('fetch', get.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('asking the model', () => {
  it('sends its key and only what the model reads, without saying which sentences they are', async () => {
    get.mockResolvedValueOnce(answers('v1'));
    expect(await ask()).toEqual([[0, 1]]);
    const [url, init] = get.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${URL_OF_MODEL}/`);
    expect(init?.headers).toMatchObject({ 'modal-key': 'wk-test', 'modal-secret': 'ws-test' });
    const { s, opts, ja, en, who } = ITEM;
    expect(JSON.parse(String(init?.body))).toEqual({ items: [{ s, opts, ja, en, who }], dictionary: [] });
  });

  it('goes for an answer that takes long, but never takes the key elsewhere', async () => {
    get
      .mockResolvedValueOnce(moved(`${URL_OF_MODEL}/?__modal_function_call_id=1`))
      .mockResolvedValueOnce(answers('v1'));
    expect(await ask()).toEqual([[0, 1]]);
    expect(get.mock.calls[1]?.[1]?.method).toBeUndefined();

    get.mockResolvedValueOnce(moved('https://example.com/'));
    await expect(ask()).rejects.toMatchObject({ problem: 'offline' });
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('tells a key that is not good from a model that does not answer or is another one', async () => {
    get.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(ask()).rejects.toMatchObject({ problem: 'key' });
    get.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await expect(ask()).rejects.toMatchObject({ problem: 'offline' });
    get.mockRejectedValueOnce(new Error('no network'));
    await expect(ask()).rejects.toMatchObject({ problem: 'offline' });
    get.mockResolvedValueOnce(answers('v2'));
    await expect(ask()).rejects.toMatchObject({ problem: 'offline' });
  });
});
