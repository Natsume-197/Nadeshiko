import { describe, expect, test } from 'vitest';
import type { WordStateInfo } from '~/composables/useVocabulary';
import { standingOf, wordChoices } from './wordMenu';

test('a word keeps its unified standing across vocabulary and study', () => {
  expect(
    (
      [
        'known',
        'mature',
        'mastered',
        'covered',
        'young',
        'learning',
        'new',
        'suspended',
        'ignored',
        'unknown',
        null,
        undefined,
      ] as const
    ).map(standingOf),
  ).toEqual([
    'mastered',
    'mature',
    'mastered',
    'covered',
    'young',
    'learning',
    'new',
    'suspended',
    'ignored',
    'unknown',
    'unknown',
    'unknown',
  ]);
});

describe('the menu of a word', () => {
  const CARD = { card: '1:x:reading' };
  test.each<[string, Partial<WordStateInfo> | undefined, string]>([
    ['nobody said anything of', undefined, 'know ignore | study'],
    ['unknown', { state: 'unknown' }, 'know ignore | study'],
    ['mastered', { state: 'mastered', manual: true }, 'dontKnow ignore | study'],
    ['known through another', { state: 'covered' }, 'dontKnow ignore | study'],
    ['ignored', { state: 'ignored', manual: true }, 'know dontIgnore | study'],
    ['with a card', { state: 'learning', ...CARD }, 'know ignore | stop'],
    ['mature, whose card still comes back', { state: 'mature', ...CARD }, 'dontKnow ignore | stop'],
    ['with a suspended card', { state: 'suspended', ...CARD, paused: true }, 'know ignore | studyAgain'],
    [
      'mastered by hand, which paused its card',
      { state: 'mastered', manual: true, ...CARD, paused: true },
      'dontKnow ignore | study',
    ],
    [
      'ignored by hand, which paused its card',
      { state: 'ignored', manual: true, ...CARD, paused: true },
      'know dontIgnore | study',
    ],
    ['in a deck of their Anki', { state: 'learning', anki: 'anki:7' }, 'know ignore | '],
    ['studied in another app', { state: 'young', app: 'wanikani' }, 'know ignore | study'],
    ['studied because a mark says so', { state: 'new', manual: true }, 'know ignore | study stop'],
  ])('one %s', (_, info, choices) => {
    const { say, study } = wordChoices(info && { state: 'unknown', manual: false, ...info });
    expect(`${say.join(' ')} | ${study.join(' ')}`).toBe(choices);
  });
});
