import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchCharacters } from '@app/services/mediaNames/characters';

const anilist = vi.fn();

const page = (titles: Array<{ id: number; names: string[]; more?: boolean }>) =>
  new Response(
    JSON.stringify({
      data: {
        Page: {
          media: titles.map(({ id, names, more = false }) => ({
            id,
            characters: {
              pageInfo: { hasNextPage: more },
              nodes: names.map((native) => ({ name: { native, first: 'First', last: null } })),
            },
          })),
        },
      },
    }),
  );
const variables = (call: number) => JSON.parse(anilist.mock.calls[call]?.[1].body).variables;

beforeEach(() => {
  anilist.mockReset();
  vi.stubGlobal('fetch', anilist);
});
afterEach(() => vi.unstubAllGlobals());

describe('the characters of a title', () => {
  it('asks for fifty titles at once, and for more pages only of those that have them', async () => {
    anilist
      .mockResolvedValueOnce(
        page([
          { id: 1, names: ['月'], more: true },
          { id: 2, names: ['照橋'] },
        ]),
      )
      .mockResolvedValueOnce(page([{ id: 1, names: ['弥'] }]));

    const found = await fetchCharacters([1, 2, 3], 0);

    expect(anilist).toHaveBeenCalledTimes(2);
    expect(variables(0)).toEqual({ ids: [1, 2, 3], page: 1 });
    expect(variables(1)).toEqual({ ids: [1], page: 2 });
    expect(found.get(1)?.map(({ native }) => native)).toEqual(['月', '弥']);
    expect(found.get(2)).toEqual([{ native: '照橋', first: 'First', last: null }]);
    expect(found.get(3)).toEqual([]);
  });

  it('leaves out titles it could not ask about, so they are asked again, and keeps the rest', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => i + 1);
    anilist
      .mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(page([{ id: 51, names: [] }]));

    expect([...(await fetchCharacters(ids, 0)).keys()]).toEqual([51]);
  });
});
