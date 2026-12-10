import { describe, expect, it, vi } from 'vitest';

type FakeEvent = { params: Record<string, string> };
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
vi.stubGlobal('defineCachedEventHandler', (handler: unknown) => handler);
vi.stubGlobal('getRouterParam', (event: FakeEvent, name: string) => event.params[name]);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input),
);

let pages: Array<Record<string, unknown>> = [];
let failure: unknown = null;
const paginate = vi.fn(async function* () {
  if (failure) throw failure;
  yield* pages;
});
vi.stubGlobal('useServerSdk', () => ({ listEpisodes: { paginate } }));

const handler = (await import('./[publicId].get')).default as unknown as (event: FakeEvent) => Promise<unknown>;

describe('the media episodes route', () => {
  it('returns every episode with only the fields the page reads', async () => {
    failure = null;
    pages = [
      {
        episodeNumber: 1,
        titleEn: 'Rebirth',
        titleJa: null,
        segmentCount: 258,
        lengthSeconds: 1380,
        thumbnailUrl: 'x',
      },
      { episodeNumber: 2, segmentCount: 307 },
    ];

    await expect(handler({ params: { publicId: 'abc123' } })).resolves.toEqual([
      {
        episodeNumber: 1,
        titleEn: 'Rebirth',
        titleRomaji: null,
        titleJa: null,
        lengthSeconds: 1380,
        segmentCount: 258,
      },
      { episodeNumber: 2, titleEn: null, titleRomaji: null, titleJa: null, lengthSeconds: null, segmentCount: 307 },
    ]);
    expect(paginate).toHaveBeenCalledWith({ mediaPublicId: 'abc123', take: 100 });
  });

  it('rejects ids that are not a public id', async () => {
    await expect(handler({ params: { publicId: '../x' } })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('turns an unknown title into a 404', async () => {
    failure = { status: 404 };
    await expect(handler({ params: { publicId: 'gone' } })).rejects.toMatchObject({ statusCode: 404 });
  });
});
