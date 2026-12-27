import { describe, expect, test } from 'vitest';
import { actionOf, keyLabel, keyName, keyRows, keysInUse, ratingOf, withKey } from './studyKeys';

const pressed = (key: string, more: Partial<KeyboardEvent> = {}) => keyName({ key, ...more } as KeyboardEvent);

describe('changing a key', () => {
  test('takes it from what had it, and the usual one again is no change', () => {
    const swapped = withKey({}, 'undo', 's');
    expect(swapped).toEqual({ undo: 's', scene: '' });
    expect(withKey(swapped, 'scene', 'u')).toEqual({ undo: 's', scene: 'u' });
    expect(withKey(withKey(swapped, 'undo', 'u'), 'scene', 's')).toEqual({});
  });

  test('leaves the others without any as they were', () => {
    expect(withKey({ undo: '' }, 'scene', '')).toEqual({ undo: '', scene: '' });
  });
});

describe('what a key does', () => {
  test('is what the reader gave it, then the usual, then the arrows and Enter', () => {
    expect(['u', ' ', 'enter', 'arrowleft', 'q', ''].map((key) => actionOf(key))).toEqual([
      'undo',
      'reveal',
      'reveal',
      'again',
      null,
      null,
    ]);
    const changed = { undo: 'arrowleft', edit: '' };
    expect(['arrowleft', 'u', 'e'].map((key) => actionOf(key, changed))).toEqual(['undo', null, null]);
  });

  test('the ones in use are those of the card’s page too', () => {
    const keys = keysInUse({ undo: 'x', scene: '' });
    expect(keys).toEqual(expect.arrayContaining([' ', 'x', 'enter', 'arrowright', 'escape']));
    expect(keys).not.toContain('u');
    expect(keys).not.toContain('s');
    expect(keys).not.toContain('');
  });

  test('with two buttons the second key is the second button, and the fourth is none', () => {
    const answers = (['again', 'hard', 'good', 'easy', 'undo'] as const).map((key) => [
      ratingOf(key, 2),
      ratingOf(key, 4),
    ]);
    expect(answers).toEqual([
      [1, 1],
      [3, 2],
      [3, 3],
      [null, 4],
      [null, null],
    ]);
  });
});

test('a key goes by its name, and those of the system are not given to anything', () => {
  expect(['A', ' ', '/', 'ArrowUp', 'F2', 'あ', 'ñ'].map((key) => pressed(key))).toEqual([
    'a',
    ' ',
    '/',
    'arrowup',
    'f2',
    'あ',
    'ñ',
  ]);
  expect(['Shift', 'Dead', 'Tab', 'Escape', 'Process', 'Unidentified'].map((key) => pressed(key))).toEqual(
    Array(6).fill(null),
  );
  expect(pressed('s', { ctrlKey: true })).toBeNull();
  expect(pressed('s', { isComposing: true })).toBeNull();
  expect([' ', 'arrowleft', 'f2', 's'].map((key) => keyLabel(key, 'Space'))).toEqual(['Space', '←', 'F2', 'S']);
});

test('the list of keys follows the buttons on the screen', () => {
  const answers = (changed: Parameters<typeof keyRows>[0], four: boolean) =>
    keyRows(changed, four).flatMap(({ action, key }) =>
      ['again', 'hard', 'good', 'easy'].includes(action) ? key : [],
    );
  expect(answers({}, true)).toEqual(['1', '2', '3', '4']);
  expect(answers({}, false)).toEqual(['1', '2']);
  expect(answers({ good: 'g' }, false)).toEqual(['1', 'g']);
  // The second number says something else now.
  expect(answers({ undo: '2', hard: '' }, false)).toEqual(['1', '3']);
});
