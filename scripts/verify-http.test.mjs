import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mediaDetailProblems, searchFixtureProblems } from './verify-http.mjs';

test('an empty search body is a blocker', () => {
  const problems = searchFixtureProblems(
    { segments: [] },
    { segmentPublicId: 'seg', textJa: '彼女', mediaPublicId: 'mediaPublicId1' },
  );
  assert.match(problems.join('\n'), /empty 200/);
});

test('a search body must match the predeclared identity', () => {
  const expected = { segmentPublicId: 'seg', textJa: '彼女', mediaPublicId: 'mediaPublicId1' };
  assert.deepEqual(
    searchFixtureProblems(
      { segments: [{ publicId: 'seg', textJa: { content: '彼女' }, mediaPublicId: 'mediaPublicId1' }] },
      expected,
    ),
    [],
  );
  const wrong = searchFixtureProblems(
    { segments: [{ publicId: 'other', textJa: { content: '彼女' }, mediaPublicId: 'mediaPublicId1' }] },
    expected,
  );
  assert.match(wrong.join('\n'), /other/);
});

test('media detail checks the declared public id', () => {
  assert.deepEqual(
    mediaDetailProblems(
      { publicId: 'mediaPublicId1', slug: 'bocchi' },
      { mediaPublicId: 'mediaPublicId1', slug: 'bocchi' },
    ),
    [],
  );
  assert.match(mediaDetailProblems({ publicId: 'nope' }, { mediaPublicId: 'mediaPublicId1' }).join('\n'), /nope/);
});
