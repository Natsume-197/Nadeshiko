import { request } from '../helpers/http';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createTestApp, setupTestSuite, type TestServer } from '../helpers/setup';

/** Whether the request looks like it came through our own frontend proxy. */
let fromInternalProxy = false;
vi.mock('@lib/internalProxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@lib/internalProxy')>()),
  isInternalProxyRequest: () => fromInternalProxy,
}));

const { jlptVocabulary, jlptVocabularyCounts } = vi.hoisted(() => ({
  jlptVocabulary: vi.fn(),
  jlptVocabularyCounts: vi.fn(),
}));
vi.mock('@app/services/dictionary/vocabulary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/dictionary/vocabulary')>()),
  jlptVocabulary,
  jlptVocabularyCounts,
}));

setupTestSuite();

const WORD = {
  id: 'jmdict:1587040',
  headword: '言う',
  reading: 'いう',
  furigana: [{ text: '言', ruby: 'い' }, { text: 'う' }],
  gloss: 'to say',
  frequency: 3,
};

let app: TestServer;

beforeEach(() => {
  fromInternalProxy = false;
  jlptVocabulary.mockReset();
  jlptVocabulary.mockResolvedValue([WORD]);
  jlptVocabularyCounts.mockReset();
  jlptVocabularyCounts.mockResolvedValue([
    { level: 5, count: 673 },
    { level: 4, count: 633 },
  ]);
  app ??= createTestApp();
});

describe('GET /v1/dictionary/vocabulary', () => {
  it('refuses anything but our own frontend server', async () => {
    const res = await request(app).get('/v1/dictionary/vocabulary');

    expect(res.status).toBe(403);
    expect(jlptVocabulary).not.toHaveBeenCalled();
  });

  it('answers with the level, the counts and the words, in the asked language', async () => {
    fromInternalProxy = true;

    const res = await request(app).get('/v1/dictionary/vocabulary').query({ level: 'n4', locale: 'es' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      level: 'n4',
      levels: [
        { level: 'n5', count: 673 },
        { level: 'n4', count: 633 },
      ],
      words: [WORD],
    });
    expect(jlptVocabulary).toHaveBeenCalledWith(expect.anything(), 4, 'es');
  });

  it('defaults to N5 in English', async () => {
    fromInternalProxy = true;

    const res = await request(app).get('/v1/dictionary/vocabulary');

    expect(res.status).toBe(200);
    expect(res.body.level).toBe('n5');
    expect(jlptVocabulary).toHaveBeenCalledWith(expect.anything(), 5, 'en');
  });

  it('rejects an unknown level', async () => {
    fromInternalProxy = true;

    const res = await request(app).get('/v1/dictionary/vocabulary').query({ level: 'n6' });

    expect(res.status).toBe(400);
    expect(jlptVocabulary).not.toHaveBeenCalled();
  });
});
