import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { smallPicture } from './smallPicture';

/** The browser's side: how large the picture is, which kinds it writes and how much they weigh. */
const browser = { width: 4_000, height: 2_000, writes: ['image/webp', 'image/jpeg'], bytes: 90_000 };
const drawn: Array<[what: string, ...values: unknown[]]> = [];
const closed = vi.fn();

class FakeCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    return {
      drawImage: (_picture: unknown, ...place: number[]) => void drawn.push(['picture', ...place]),
      fillRect: (...place: number[]) => void drawn.push(['behind', ...place]),
    };
  }
  async convertToBlob({ type }: { type: string }) {
    // One that it does not write comes as PNG, and says so.
    return new Blob([new Uint8Array(browser.bytes)], { type: browser.writes.includes(type) ? type : 'image/png' });
  }
}

beforeEach(() => {
  Object.assign(browser, { width: 4_000, height: 2_000, writes: ['image/webp', 'image/jpeg'], bytes: 90_000 });
  drawn.length = 0;
  closed.mockClear();
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  vi.stubGlobal('createImageBitmap', async () => ({ width: browser.width, height: browser.height, close: closed }));
});
afterEach(() => vi.unstubAllGlobals());

/** A file of this size that begins like this. */
function picture(size: number, start = '\xff\xd8\xff'): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set(Uint8Array.from(start, (letter) => letter.charCodeAt(0)));
  return bytes;
}

describe('a picture', () => {
  test('that is small already is left alone', async () => {
    const small = picture(150_000);
    expect(await smallPicture(small)).toBe(small);
    expect(drawn).toEqual([]);
  });

  test('that is large is drawn again, no longer than a card has use for', async () => {
    expect((await smallPicture(picture(2_000_000))).length).toBe(90_000);
    expect(drawn).toEqual([['picture', 0, 0, 1_280, 640]]);
    expect(closed).toHaveBeenCalled();
  });

  test('that is not large, but heavy, keeps its size', async () => {
    Object.assign(browser, { width: 640, height: 1 });
    await smallPicture(picture(400_000));
    expect(drawn).toEqual([['picture', 0, 0, 640, 1]]);
  });

  test('stays as it was when drawing it again saves nothing', async () => {
    browser.bytes = 300_000;
    const heavy = picture(200_000);
    expect(await smallPicture(heavy)).toBe(heavy);
  });

  test('is a JPEG in a browser that does not write WebP, with white where nothing was', async () => {
    browser.writes = ['image/jpeg'];
    expect((await smallPicture(picture(2_000_000))).length).toBe(90_000);
    expect(drawn.at(-1)).toEqual(['behind', 0, 0, 1_280, 640]);
  });

  test('that this browser cannot read goes as it is', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('unknown format')));
    const strange = picture(2_000_000);
    expect(await smallPicture(strange)).toBe(strange);
  });

  test.each([
    ['a GIF', 'GIF89a'],
    ['a WebP that moves', `RIFF....WEBPVP8X....${String.fromCharCode(2)}`],
    ['a PNG that moves', '\x89PNG....IHDR....acTL'],
    ['an AVIF that moves', '....ftypavis'],
  ])('that moves goes on moving, unless it is huge: %s', async (_name, start) => {
    const moving = picture(2_900_000, start);
    expect(await smallPicture(moving)).toBe(moving);
    expect((await smallPicture(picture(3_100_000, start))).length).toBe(90_000);
  });

  test('of the same kinds that does not move is like the others', async () => {
    await smallPicture(picture(400_000, `RIFF....WEBPVP8X....${String.fromCharCode(16)}`));
    await smallPicture(picture(400_000, '\x89PNG....IHDR....IDAT'));
    expect(drawn).toHaveLength(2);
  });
});
