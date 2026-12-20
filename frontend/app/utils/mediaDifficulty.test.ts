import { expect, test } from 'vitest';
import { mediaDifficultyBand } from './mediaDifficulty';

test('bands the 0-10 score first and falls back to the frequency rank', () => {
  expect(mediaDifficultyBand({ difficultyScore: 4.49 })).toBe(1);
  expect(mediaDifficultyBand({ difficultyScore: 4.5 })).toBe(2);
  expect(mediaDifficultyBand({ difficultyScore: 6.8, avgDifficulty: 1 })).toBe(3);
  expect(mediaDifficultyBand({ avgDifficulty: 2999 })).toBe(1);
  expect(mediaDifficultyBand({ avgDifficulty: 3000 })).toBe(2);
  expect(mediaDifficultyBand({ avgDifficulty: 3085 })).toBe(3);
  expect(mediaDifficultyBand({ difficultyScore: null, avgDifficulty: null })).toBeUndefined();
});
