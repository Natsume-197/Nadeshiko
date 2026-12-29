import { describe, expect, test } from 'vitest';
import { dragChoice, dragOf } from './cardDrag';

const names = (options: Parameters<typeof dragOf>[0]) => {
  const { left, right } = dragOf(options);
  return [left?.name ?? null, right?.name ?? null];
};

describe('dragging the card', () => {
  test('fails to the left and passes to the right with a finger, until the reader says otherwise', () => {
    expect(dragOf({ buttons: 2 })).toMatchObject({
      touch: true,
      mouse: false,
      left: { rating: 1, name: 'failed' },
      right: { rating: 3, name: 'knew' },
    });
  });

  test('answers what the reader chose for each side', () => {
    expect(names({ buttons: 2, swipeLeft: 'good', swipeRight: 'again' })).toEqual(['knew', 'failed']);
    expect(names({ buttons: 4, swipeLeft: 'hard', swipeRight: 'easy' })).toEqual(['hard', 'easy']);
    expect(names({ buttons: 2, swipeLeft: 'none' })).toEqual([null, 'knew']);
  });

  test('with two buttons, an answer of the four that passes is the one that passes', () => {
    expect(names({ buttons: 2, swipeLeft: 'hard', swipeRight: 'easy' })).toEqual(['knew', 'knew']);
    expect([dragChoice('easy', 2), dragChoice('easy', 4), dragChoice('none', 2)]).toEqual(['good', 'easy', 'none']);
  });

  test('moves nothing when neither side answers', () => {
    const drag = dragOf({ buttons: 2, swipeMouse: true, swipeLeft: 'none', swipeRight: 'none' });
    expect([drag.touch, drag.mouse]).toEqual([false, false]);
  });
});
