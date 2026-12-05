import { request } from '../helpers/http';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createTestApp, setupTestSuite, type TestServer } from '../helpers/setup';

/** Whether the request looks like it came through our own frontend proxy. */
let fromInternalProxy = false;
vi.mock('@lib/internalProxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@lib/internalProxy')>()),
  isInternalProxyRequest: () => fromInternalProxy,
}));

const { grammarIndex, grammarLesson } = vi.hoisted(() => ({ grammarIndex: vi.fn(), grammarLesson: vi.fn() }));
vi.mock('@app/services/grammar/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/grammar/store')>()),
  grammarIndex,
  grammarLesson,
}));

setupTestSuite();

const INDEX = {
  level: 'N5',
  levels: [{ level: 'N5', points: 1 }],
  units: [
    {
      number: 1,
      title: 'Unit',
      points: [
        { slug: 'desu', pattern: 'です', meaning: 'to be', order: 1, sentences: 3, search: true, searchSlug: 'desu' },
      ],
    },
  ],
};

const LESSON = {
  slug: 'desu',
  level: 'N5',
  unit: { number: 1, title: 'Unit', size: 1 },
  order: 1,
  pattern: 'です',
  search: true,
  searchSlug: 'desu',
  sentences: 3,
  text: {
    meaning: 'to be',
    summary: 's',
    details: { category: 'c', attachesTo: 'a', register: 'r' },
    structure: { standard: [], formal: [] },
    usage: [],
    synonyms: [],
    related: [],
  },
  previous: null,
  next: null,
  existing: [],
  // Picks whose sentences are gone are dropped from the answer.
  picks: {
    structure: { standard: [{ publicId: 'gone1', b: 0, e: 2 }, null], formal: [{ publicId: 'gone2', b: 0, e: 2 }] },
    usage: [[{ publicId: 'gone3', b: 0, e: 2 }, null]],
    scenes: [{ publicId: 'gone4', b: 0, e: 2 }],
  },
};

let app: TestServer;

beforeEach(() => {
  fromInternalProxy = false;
  grammarIndex.mockReset();
  grammarIndex.mockResolvedValue(INDEX);
  grammarLesson.mockReset();
  grammarLesson.mockResolvedValue(LESSON);
  app ??= createTestApp();
});

describe('GET /v1/grammar', () => {
  it('refuses anything but our own frontend server', async () => {
    const res = await request(app).get('/v1/grammar');

    expect(res.status).toBe(403);
    expect(grammarIndex).not.toHaveBeenCalled();
  });

  it('answers the level asked for, N5 by default', async () => {
    fromInternalProxy = true;

    const res = await request(app).get('/v1/grammar');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(INDEX);
    expect(grammarIndex).toHaveBeenCalledWith(expect.anything(), 'N5');
  });
});

describe('GET /v1/grammar/{slug}', () => {
  it('refuses anything but our own frontend server', async () => {
    const res = await request(app).get('/v1/grammar/desu');

    expect(res.status).toBe(403);
  });

  it('is a 404 for a lesson that does not exist', async () => {
    fromInternalProxy = true;
    grammarLesson.mockResolvedValue(null);

    const res = await request(app).get('/v1/grammar/nope');

    expect(res.status).toBe(404);
  });

  it('answers the lesson without its raw picks, leaving out sentences that are gone', async () => {
    fromInternalProxy = true;

    const res = await request(app).get('/v1/grammar/desu');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ slug: 'desu', sentenceCount: 3, examples: [], scenes: [], media: {} });
    expect(res.body).not.toHaveProperty('picks');
  });
});
