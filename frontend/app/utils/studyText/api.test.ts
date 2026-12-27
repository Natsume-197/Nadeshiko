import { expect, test } from 'vitest';
import { STUDY_TEXT_LIMITS } from '@brigadasos/nadeshiko-shared/study';
import { stretchOf } from './api';

test('a stretch takes as many sentences as one request may carry', () => {
  const short = Array.from({ length: 1_000 }, (_, i) => `猫${i}`);
  expect(stretchOf(short, 0)).toEqual(short.slice(0, STUDY_TEXT_LIMITS.sentences));
  expect(stretchOf(short, 900)).toEqual(short.slice(900));
  expect(stretchOf(short, 1_000)).toEqual([]);
  const long = Array.from({ length: 100 }, () => '猫'.repeat(STUDY_TEXT_LIMITS.sentence));
  expect(stretchOf(long, 0)).toHaveLength(STUDY_TEXT_LIMITS.characters / STUDY_TEXT_LIMITS.sentence);
});
