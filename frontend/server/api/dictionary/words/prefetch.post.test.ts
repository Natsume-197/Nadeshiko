import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import { PREDICTION_LEMMA_MAX, PREDICTION_POS_MAX, WORDS_PER_PREDICTION } from '#shared/utils/wordPrediction';

const { identify, stack, cookie } = vi.hoisted(() => ({
  identify: vi.fn(),
  stack: vi.fn(),
  cookie: vi.fn(),
}));
vi.mock('~~/server/utils/dictionary/nadeshiko', () => ({ nadeshikoDictionary: { identify } }));
vi.mock('~~/server/utils/dictionaryReader', () => ({ customDictionaryStack: stack, readerCookie: cookie }));
vi.mock('~~/server/utils/v1ProxyPolicy', () => ({ dictionaryLookupLimit: { max: 120 }, enforceIpRateLimit: vi.fn() }));
vi.mock('h3', async (original) => ({
  ...(await original<typeof import('h3')>()),
  readBody: (event: { body: unknown }) => event.body,
  getRequestHeader: (_event: unknown, key: string) => (key === 'content-length' ? '300' : 'application/json'),
  setResponseHeader: (event: { headers: Record<string, string> }, key: string, value: string) => {
    event.headers[key] = value;
  },
}));
import handler from './prefetch.post';

const word = (lemma: string) => ({ lemma, surface: lemma, reading: 'ネコ', pos: 'noun' });
const cat = { id: 'cat', headword: '猫' };
const headers: Record<string, string> = {};
const run = (words: unknown[], destroyed = false) =>
  handler({
    headers,
    body: { locale: 'es', words },
    node: { res: { destroyed } },
  } as unknown as H3Event);

beforeEach(() => {
  vi.resetAllMocks();
  stack.mockResolvedValue({ hasStack: false, fingerprint: null });
  identify.mockResolvedValue({ candidates: [cat] });
});

describe('sentence prefetch', () => {
  it('matches the word card, preserves hints and skips duplicate words', async () => {
    identify.mockResolvedValue({ candidates: [{ id: 'name', name: true }, cat] });
    const result = await run([word('猫'), word('猫')]);
    expect(result.answers).toEqual([{ candidates: [cat], nameOnly: false }, null]);
    expect(identify).toHaveBeenCalledExactlyOnceWith({ ...word('猫'), locale: 'es' }, {});
    expect(headers['cache-control']).toBe('private, no-store');
    expect(cookie).not.toHaveBeenCalled();
  });

  it('uses the session and drops partial, failed, stale and oversized answers without moving positions', async () => {
    stack.mockResolvedValue({ hasStack: true, fingerprint: 'fp' });
    cookie.mockReturnValue('reader');
    const ok = { candidates: [cat], stackFingerprint: 'fp' };
    identify
      .mockResolvedValueOnce({ ...ok, pending: true })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...ok, stackFingerprint: 'old' })
      .mockResolvedValueOnce(ok)
      .mockResolvedValueOnce({ ...ok, candidates: [{ ...cat, headword: '猫'.repeat(200_000) }] });
    const result = await run(Array.from('猫犬山海川', word));
    expect(identify).toHaveBeenCalledWith({ ...word('猫'), locale: 'es' }, { readerCookie: 'reader' });
    expect(result.answers).toEqual([null, null, null, { ...ok, nameOnly: false }, null]);
    expect(stack).toHaveBeenCalledOnce();
  });

  it('answers a whole screen of words in one request, one lookup at a time', async () => {
    let running = 0;
    let most = 0;
    identify.mockImplementation(async () => {
      most = Math.max(most, ++running);
      await Promise.resolve();
      running--;
      return { candidates: [cat] };
    });
    const { answers } = await run(Array.from({ length: WORDS_PER_PREDICTION }, (_, i) => word(`w${i}`)));
    expect(answers).toHaveLength(WORDS_PER_PREDICTION);
    expect(answers).not.toContain(null);
    expect(most).toBe(1);
  });

  it('ends the answers at the first word it had no room or no time for', async () => {
    const big = { candidates: [{ ...cat, headword: '猫'.repeat(60_000) }] };
    identify.mockResolvedValue(big);
    expect((await run(Array.from('猫犬山海', word))).answers).toHaveLength(2);

    identify.mockResolvedValue({ candidates: [cat] });
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    identify.mockImplementationOnce(async () => {
      now.mockReturnValue(1000);
      return { candidates: [cat] };
    });
    expect((await run(Array.from('猫犬山海', word))).answers).toHaveLength(1);
    now.mockRestore();
  });

  it('does no work after disconnect or without a required reader session', async () => {
    await run([word('猫')], true);
    stack.mockResolvedValue({ hasStack: true, fingerprint: 'fp' });
    expect((await run([word('猫')])).answers).toEqual([]);
    expect(identify).not.toHaveBeenCalled();
  });

  it('rejects invalid or excessive batches before requesting the dictionary', async () => {
    for (const words of [
      [],
      Array(WORDS_PER_PREDICTION + 1).fill(word('猫')),
      [word('')],
      [word('猫'.repeat(PREDICTION_LEMMA_MAX + 1))],
      [{ ...word('猫'), pos: 'x'.repeat(PREDICTION_POS_MAX + 1) }],
    ]) {
      await expect(run(words)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(identify).not.toHaveBeenCalled();
  });

  it('declines a second batch instead of adding lookups while one runs, and accepts the next', async () => {
    const gate = Promise.withResolvers<{ candidates: (typeof cat)[] }>();
    identify.mockReturnValueOnce(gate.promise);
    const first = run(Array.from('猫犬海', word));
    await vi.waitFor(() => expect(identify).toHaveBeenCalledTimes(1));
    expect((await run([word('木')])).answers).toEqual([]);
    expect(identify).toHaveBeenCalledTimes(1);
    gate.resolve({ candidates: [cat] });
    expect((await first).answers).toHaveLength(3);
    expect((await run([word('木')])).answers).toHaveLength(1);
  });

  it('makes room for the next batch after one fails', async () => {
    stack.mockRejectedValueOnce(new Error('no session'));
    await expect(run([word('猫')])).rejects.toThrow('no session');
    expect((await run([word('猫')])).answers).toHaveLength(1);
  });
});
