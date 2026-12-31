import { expect, test, vi } from 'vitest';
import { studyI18n } from '../../test/study-i18n';
import { useWordPlace } from './useWordPlace';
import type { WordStateInfo } from './useVocabulary';

vi.stubGlobal('useI18n', () => studyI18n);

const CARD = { card: '1:x:reading' };

test.each<[string, Partial<WordStateInfo>]>([
  ['Immersion · tomorrow', { ...CARD, deck: 'Immersion', dueIn: 1 }],
  ['Immersion · in 4 days', { ...CARD, deck: 'Immersion', dueIn: 4 }],
  ['Immersion', { ...CARD, deck: 'Immersion' }],
  ['Immersion · suspended', { ...CARD, deck: 'Immersion', paused: true, dueIn: 4 }],
  ['today', { ...CARD, dueIn: 0 }],
  ['Mining · tomorrow', { anki: 'anki:7', deck: 'Mining', dueIn: 1 }],
  ['WaniKani', { app: 'wanikani' }],
  ['', {}],
  ['', { state: 'known', ...CARD, deck: 'Immersion', dueIn: 90 }],
  ['', { state: 'ignored', ...CARD, paused: true }],
])('"%s" is where it is studied', (place, info) => {
  expect(useWordPlace().placeOf({ state: 'learning', manual: false, ...info })).toBe(place);
});
