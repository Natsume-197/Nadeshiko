import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useCardSwipe } from './useCardSwipe';

/** What the mouse had selected before it was a drag. */
const removeAllRanges = vi.fn();
vi.stubGlobal('getSelection', () => ({ removeAllRanges }));

let answers: string[];
let enabled: boolean;
let withMouse: boolean;
let swipe: ReturnType<typeof useCardSwipe>;
beforeEach(() => {
  answers = [];
  enabled = true;
  withMouse = false;
  swipe = useCardSwipe({
    enabled: (mouse) => (mouse ? withMouse : enabled),
    onAnswer: (side) => void answers.push(side),
  });
});

const at = (x: number, y = 300, pointerType = 'touch', buttons = 1, button = 0) =>
  ({
    pointerId: 1,
    isPrimary: true,
    pointerType,
    buttons,
    button,
    clientX: x,
    clientY: y,
    currentTarget: {},
  }) as unknown as PointerEvent;

/** Moves a finger through these points and lifts it at the last one. */
function drag(points: Array<[number, number]>, pointerType = 'touch') {
  const [first, ...rest] = points;
  swipe.onPointerdown(at(first?.[0] ?? 0, first?.[1], pointerType));
  for (const [x, y] of rest) swipe.onPointermove(at(x, y, pointerType));
  const last = points.at(-1);
  swipe.onPointerup(at(last?.[0] ?? 0, last?.[1], pointerType));
}

describe('a swipe', () => {
  test('to the right is known, to the left is not', () => {
    drag([
      [100, 300],
      [150, 302],
      [200, 305],
    ]);
    drag([
      [300, 300],
      [250, 302],
      [200, 305],
    ]);
    expect(answers).toEqual(['right', 'left']);
  });

  test('let go before it counts puts the card back', () => {
    drag([
      [100, 300],
      [185, 300],
    ]);
    expect(answers).toEqual([]);
    expect([swipe.offset.value, swipe.dragging.value]).toEqual([0, false]);
  });

  test('says which side it would answer while the finger is still down', () => {
    swipe.onPointerdown(at(100));
    swipe.onPointermove(at(170));
    expect([swipe.offset.value, swipe.side.value]).toEqual([70, null]);
    swipe.onPointermove(at(195));
    expect([swipe.offset.value, swipe.side.value]).toEqual([95, 'right']);
  });

  test('that starts up or down is the page scrolling', () => {
    drag([
      [100, 300],
      [115, 340],
      [260, 340],
    ]);
    expect(answers).toEqual([]);
  });

  test('is for the mouse too when the reader wants, with its main button', () => {
    withMouse = true;
    drag(
      [
        [100, 300],
        [250, 300],
      ],
      'mouse',
    );
    expect(answers).toEqual(['right']);
    expect(removeAllRanges).toHaveBeenCalledTimes(1);
    swipe.onPointerdown(at(100, 300, 'mouse', 2, 2));
    swipe.onPointermove(at(250, 300, 'mouse', 2));
    expect(swipe.offset.value).toBe(0);
  });

  test('with a mouse let go outside the card ends there', () => {
    withMouse = true;
    swipe.onPointerdown(at(100, 300, 'mouse'));
    swipe.onPointermove(at(250, 300, 'mouse', 0));
    swipe.onPointerup(at(250, 300, 'mouse', 0));
    expect([answers, swipe.offset.value]).toEqual([[], 0]);
  });

  test('is for fingers and pens: a mouse selects text', () => {
    drag(
      [
        [100, 300],
        [250, 300],
      ],
      'mouse',
    );
    drag(
      [
        [100, 300],
        [250, 300],
      ],
      'pen',
    );
    expect(answers).toEqual(['right']);
  });

  test('does nothing before the answer shows', () => {
    enabled = false;
    drag([
      [100, 300],
      [250, 300],
    ]);
    enabled = true;
    drag([
      [100, 300],
      [250, 300],
    ]);
    expect(answers).toEqual(['right']);
  });

  test('the browser taking the gesture over cancels it', () => {
    swipe.onPointerdown(at(100));
    swipe.onPointermove(at(250));
    swipe.onPointercancel();
    swipe.onPointerup(at(250));
    expect(answers).toEqual([]);
    expect(swipe.offset.value).toBe(0);
  });
});

test('the click that follows a drag never reaches what is under the finger, and the next one does', () => {
  const click = () => {
    let stopped = false;
    const event = { preventDefault: () => {}, stopPropagation: () => void (stopped = true) } as unknown as MouseEvent;
    swipe.onClickCapture(event);
    return stopped;
  };
  drag([
    [100, 300],
    [140, 300],
  ]);
  expect([click(), click()]).toEqual([true, false]);
});
