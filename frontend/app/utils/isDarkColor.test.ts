import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isDarkColor } from './isDarkColor';

/** The browser is who understands the colour: here it only knows these. */
const PIXELS: Record<string, number[]> = {
  black: [0, 0, 0],
  ivory: [255, 255, 240],
  blue: [0, 0, 255],
  lime: [0, 255, 0],
};
let context: object | null;

beforeEach(() => {
  let pixel: number[] = [];
  context = {
    set fillStyle(color: string) {
      pixel = PIXELS[color] ?? [];
    },
    fillRect: vi.fn(),
    getImageData: () => ({ data: [...pixel, 255] }),
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
});

describe('isDarkColor', () => {
  it('goes by how light a colour looks, not by its numbers', () => {
    expect(['black', 'ivory', 'blue', 'lime'].map(isDarkColor)).toEqual([true, false, true, false]);
  });

  it('is dark, like the site, when the browser cannot tell', () => {
    context = null;
    expect(isDarkColor('ivory')).toBe(true);
  });
});
