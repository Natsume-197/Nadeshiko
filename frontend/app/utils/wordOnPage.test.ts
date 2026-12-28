// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { wordOnPage } from './wordOnPage';

const box = (left: number, top: number, width: number, height: number) => new DOMRect(left, top, width, height);
const WORD = { start: 2, end: 5 };

/** A page where the tapped letter and the pieces of its word are there. */
function page(letter: DOMRect, pieces: DOMRect[], writingMode = 'horizontal-tb') {
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({ writingMode } as CSSStyleDeclaration);
  const isThere = { value: true };
  const range = (start: number, end: number) => {
    if (!isThere.value) return;
    const rects = start === WORD.start && end === WORD.end ? pieces : [letter];
    return {
      startContainer: { parentElement: document.body },
      getBoundingClientRect: () => rects[0],
      getClientRects: () => rects,
    } as unknown as Range;
  };
  return { range, isThere };
}
const sides = ({ left, top, right, bottom }: DOMRect) => ({ left, top, right, bottom });

afterEach(() => void vi.restoreAllMocks());

describe('wordOnPage', () => {
  it('is the whole word with its furigana', () => {
    const kanji = box(100, 50, 20, 28);
    const { range } = page(kanji, [kanji, box(100, 38, 20, 12), box(120, 50, 40, 28)]);
    const word = wordOnPage(range, WORD, 2);
    expect(word.vertical).toBe(false);
    expect(sides(word.getBoundingClientRect())).toEqual({ left: 100, top: 38, right: 160, bottom: 78 });
  });

  it('is only the part in the line that was tapped, when it goes on in the next one', () => {
    const tapped = box(40, 90, 20, 28);
    const { range } = page(tapped, [box(580, 54, 20, 28), box(20, 90, 40, 28)]);
    expect(sides(wordOnPage(range, WORD, 4).getBoundingClientRect())).toEqual({
      left: 20,
      top: 90,
      right: 60,
      bottom: 118,
    });
  });

  it('goes down in vertical text, with the furigana on its right', () => {
    const tapped = box(300, 100, 28, 20);
    const next = box(264, 20, 28, 40);
    const { range } = page(tapped, [box(300, 100, 28, 60), box(328, 100, 10, 20), next], 'vertical-rl');
    const word = wordOnPage(range, WORD, 2);
    expect(word.vertical).toBe(true);
    expect(sides(word.getBoundingClientRect())).toEqual({ left: 300, top: 100, right: 338, bottom: 160 });
  });

  it('is no longer there once the page is another', () => {
    const { range, isThere } = page(box(0, 0, 20, 28), []);
    const word = wordOnPage(range, WORD, 2);
    expect(word.isConnected).toBe(true);
    isThere.value = false;
    expect(word.isConnected).toBe(false);
  });
});
