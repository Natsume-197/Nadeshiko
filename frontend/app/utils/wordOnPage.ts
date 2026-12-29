import type { CardAnchorElement } from '~/composables/useCardPlacement';

/** A stretch of the sentence, on the page of the book. Undefined once it is no longer there. */
type StretchOnPage = (start: number, end: number) => Range | undefined;

/** Its lines are at least this far apart, in letters. The furigana of a word is nearer. */
const NEXT_LINE = 1.2;

/**
 * Where a word of a book is, for its card to hang off. A word may go on in the next line, so this is only the part in
 * the line of the tapped letter, with its furigana.
 */
export function wordOnPage(
  range: StretchOnPage,
  word: { start: number; end: number },
  tapped: number,
): CardAnchorElement {
  const letter = range(tapped, tapped + 1);
  const text = letter?.startContainer.parentElement;
  const vertical = Boolean(text && getComputedStyle(text).writingMode.startsWith('vertical'));
  return {
    vertical,
    get isConnected() {
      return range(word.start, word.end) !== undefined;
    },
    getBoundingClientRect() {
      const at = letter?.getBoundingClientRect() ?? new DOMRect();
      const size = vertical ? at.height : at.width;
      const line = (part: DOMRect) => (vertical ? part.x + part.width / 2 : part.y + part.height / 2);
      const parts = [...(range(word.start, word.end)?.getClientRects() ?? [])].filter(
        (part) => Math.abs(line(part) - line(at)) < size * NEXT_LINE,
      );
      const left = Math.min(at.left, ...parts.map((part) => part.left));
      const top = Math.min(at.top, ...parts.map((part) => part.top));
      const right = Math.max(at.right, ...parts.map((part) => part.right));
      const bottom = Math.max(at.bottom, ...parts.map((part) => part.bottom));
      return new DOMRect(left, top, right - left, bottom - top);
    },
  };
}
