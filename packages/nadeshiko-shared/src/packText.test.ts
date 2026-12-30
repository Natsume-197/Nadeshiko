import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPacked, packText, unpackText } from './packText';

const TEXT = `<div class="word">食べる</div> 🍙 \ud83d\n`.repeat(5_000);

describe('a text made small', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('comes back as it was, but for the half letters that no text can have', async () => {
    const packed = await packText(TEXT);
    expect(packed.length).toBeLessThan(TEXT.length / 20);
    expect(isPacked(packed)).toBe(true);
    expect(await unpackText(packed)).toBe(TEXT.toWellFormed());
    expect(await unpackText(await packText(''))).toBe('');
  });

  it('travels as it is from a browser that cannot do it', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    const packed = await packText('食べる');
    expect(packed).toBe('t食べる');
    expect(isPacked(packed)).toBe(true);
    expect(await unpackText(packed)).toBe('食べる');
  });

  it.each([[''], ['食べる'], ['z'], ['z<b>'], ['t\0'], [7], [null]])('is not %j', (value) => {
    expect(isPacked(value)).toBe(false);
  });
});
