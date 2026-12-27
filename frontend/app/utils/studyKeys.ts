import { RATING_FAILED, RATING_KNEW, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { StudyKey, StudyOptions } from '~/utils/study';

/** The keys of a review: what each one does, and the ones the reader changed. A key goes by the name the browser gives
 * it, in lower case; '' is none. */

export type ChangedKeys = StudyOptions['keys'];

const USUAL_KEYS: Record<StudyKey, string> = {
  reveal: ' ',
  again: '1',
  hard: '2',
  good: '3',
  easy: '4',
  undo: 'u',
  replay: 'r',
  word: 'w',
  scene: 's',
  context: 'c',
  edit: 'e',
  later: '-',
  suspend: '',
  known: 'k',
  help: '?',
};
const ACTIONS = Object.keys(USUAL_KEYS) as StudyKey[];

/** Those that work too, while the reader gives them no other use. */
const ALSO: Record<string, StudyKey> = { enter: 'reveal', arrowleft: 'again', arrowright: 'good' };

export const keyFor = (action: StudyKey, changed: ChangedKeys = {}): string => changed[action] ?? USUAL_KEYS[action];

/** What a key does. */
export function actionOf(key: string, changed: ChangedKeys = {}): StudyKey | null {
  if (key === '') return null;
  return ACTIONS.find((action) => keyFor(action, changed) === key) ?? ALSO[key] ?? null;
}

/** Every key that a review takes. */
export const keysInUse = (changed: ChangedKeys = {}): string[] => [
  ...ACTIONS.map((action) => keyFor(action, changed)).filter(Boolean),
  ...Object.keys(ALSO),
  'escape',
];

const ANSWERS: readonly StudyKey[] = ['again', 'hard', 'good', 'easy'];
/** The answer something stands for, with these buttons on the screen. With two, the second key is the second button. */
export function ratingOf(action: StudyKey, buttons: 2 | 4): StudyRating | null {
  const rating = ANSWERS.indexOf(action) + 1;
  if (rating === 0) return null;
  if (buttons === 4) return rating as StudyRating;
  return action === 'easy' ? null : action === 'again' ? RATING_FAILED : RATING_KNEW;
}

/** Gives something another key, and takes it from what had it. One that has its usual key again is no change. */
export function withKey(changed: ChangedKeys, action: StudyKey, key: string): ChangedKeys {
  return Object.fromEntries(
    ACTIONS.flatMap((one) => {
      const had = keyFor(one, changed);
      const now = one === action ? key : had === key ? '' : had;
      return now === USUAL_KEYS[one] ? [] : [[one, now]];
    }),
  );
}

/** The name of a key that can be given to something: one that writes a sign, or one with a name such as F2. Null for the
 * rest, such as Shift alone. */
export function keyName({ key, ctrlKey, metaKey, altKey, isComposing }: KeyboardEvent): string | null {
  const name = key.toLowerCase();
  if (ctrlKey || metaKey || altKey || isComposing || NOT_KEYS.has(name)) return null;
  return name === ' ' || /^(?:\S|[a-z][a-z0-9]{1,19})$/u.test(name) ? name : null;
}
const NOT_KEYS = new Set([
  'shift',
  'control',
  'alt',
  'altgraph',
  'meta',
  'capslock',
  'numlock',
  'scrolllock',
  'fn',
  'dead',
  'process',
  'unidentified',
  'escape',
  'tab',
]);

const SIGNS: Record<string, string> = { arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓' };
/** How a key is written on the screen. */
export const keyLabel = (key: string, space: string): string =>
  key === ' ' ? space : (SIGNS[key] ?? key.charAt(0).toUpperCase() + key.slice(1));

/** What a key can do, in the order of the screen, by the text that says it, and the key it has. With two buttons there
 * are two answers. */
export function keyRows(
  changed: ChangedKeys | undefined,
  fourButtons: boolean,
): Array<{ action: StudyKey; text: string; key: string }> {
  const answers: Array<[StudyKey, string]> = fourButtons
    ? [
        ['again', 'study.review.again'],
        ['hard', 'study.review.hard'],
        ['good', 'study.review.good'],
        ['easy', 'study.review.easy'],
      ]
    : [
        ['again', 'study.review.failed'],
        ['good', 'study.review.knew'],
      ];
  const rows: Array<[StudyKey, string]> = [
    ['reveal', 'study.review.showAnswer'],
    ...answers,
    ['undo', 'study.review.undo'],
    ['replay', 'study.keys.replay'],
    ['word', 'study.keys.word'],
    ['scene', 'study.review.anotherScene'],
    ['context', 'study.review.context'],
    ['edit', 'study.review.edit'],
    ['later', 'study.later.action'],
    ['suspend', 'study.review.suspend'],
    ['known', 'study.review.known'],
    ['help', 'study.review.shortcuts'],
  ];
  return rows.map(([action, text]) => {
    // The second of two buttons goes by the second number too.
    const second = !fourButtons && action === 'good' && changed?.good === undefined ? keyFor('hard', changed) : '';
    return { action, text, key: second || keyFor(action, changed) };
  });
}
