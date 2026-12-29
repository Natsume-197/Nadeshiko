import { expect, test } from 'vitest';
import { isStartAnswer, knowledgeOf, START_LEVELS } from './startLevels';

test('each level knows the lists of the ones before, and leaves the harder ones', () => {
  expect(knowledgeOf('n4')).toEqual({
    rank: 1_500,
    lists: ['jlpt-n5', 'jlpt-n4'],
    past: ['jlpt-n3', 'jlpt-n2', 'jlpt-n1'],
  });
  for (const { id, rank, lists } of START_LEVELS) expect(knowledgeOf(id)).toMatchObject({ rank, lists });
});

test('the last level goes on to N1, and starting from nothing knows no list', () => {
  expect(knowledgeOf('n2').past).toEqual([]);
  expect(knowledgeOf('zero')).toMatchObject({ rank: 0, lists: [] });
  expect(knowledgeOf('zero').past).toHaveLength(5);
});

test('only a level or nothing is an answer', () => {
  expect(['zero', 'n5', 'n2'].every(isStartAnswer)).toBe(true);
  expect(['n1', '', null, 0].some(isStartAnswer)).toBe(false);
});
