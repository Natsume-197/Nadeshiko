import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyse, type Morpheme } from '@app/services/parser/sudachi';

vi.mock('@config/config', () => ({
  config: { SUDACHI_URL: 'http://sudachi.test:8000' },
}));

function makeMorpheme(surface: string): Morpheme {
  return {
    s: surface,
    b: 0,
    e: surface.length,
    pos: ['名詞', '普通名詞', '一般', '*', '*', '*'],
    d: surface,
    n: surface,
    r: surface,
    a: [],
  };
}

describe('sudachi.analyse', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('splits large inputs into concurrent batches and preserves exact input order', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let calls = 0;

    globalThis.fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { texts: string[]; mode: string };
      const callIndex = calls++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // Delay the first batch longest so later batches resolve out of order.
      await new Promise((r) => setTimeout(r, callIndex === 0 ? 30 : 5));
      inFlight--;
      return new Response(JSON.stringify({ sentences: body.texts.map((t) => [makeMorpheme(t)]) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const texts = Array.from({ length: 1200 }, (_, i) => `s-${i}`);
    const out = await analyse(texts);

    expect(calls).toBe(3); // 500 + 500 + 200
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(out).toHaveLength(1200);
    expect(out[0]?.[0]?.s).toBe('s-0');
    expect(out[500]?.[0]?.s).toBe('s-500');
    expect(out[1199]?.[0]?.s).toBe('s-1199');
  });
});
