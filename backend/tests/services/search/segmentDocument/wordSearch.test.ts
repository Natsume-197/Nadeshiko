import { beforeEach, describe, expect, it, vi } from 'vitest';

const es = vi.hoisted(() => ({ calls: 0, getMapping: async (): Promise<unknown> => ({}), warn: vi.fn() }));

vi.mock('@config/elasticsearch', () => ({
  client: {
    indices: {
      getMapping: () => {
        es.calls += 1;
        return es.getMapping();
      },
    },
  },
  INDEX_NAME: 'segments',
}));
vi.mock('@config/log', () => ({ logger: { warn: es.warn } }));
vi.mock('@app/services/search/segmentDocument/wordAttributionLookup', () => ({
  loadedWordAttributionLookup: () => ({ words: new Map(), nameIds: new Set(), lookup: new Map(), cache: new Map() }),
}));

const mappingWith = (fields: Record<string, unknown>) => ({
  segments_v1: { mappings: { properties: { textJa: { type: 'text', fields }, wordForms: { type: 'keyword' } } } },
});

/** A fresh module each time, since it remembers what it last saw of the index. */
async function load() {
  vi.resetModules();
  return import('@app/services/search/segmentDocument/wordSearch');
}

describe('loadWordSearch', () => {
  beforeEach(() => {
    es.calls = 0;
    es.warn.mockClear();
  });

  it('stays off on an index that was not rebuilt yet, even with the new fields mapped', async () => {
    es.getMapping = async () => mappingWith({ baseform: {} });
    const { loadWordSearch } = await load();

    expect(await loadWordSearch()).toBeUndefined();
  });

  it('is on once the index is rebuilt, and does not ask again for every search', async () => {
    es.getMapping = async () => mappingWith({ baseform: {}, whole: {} });
    const { loadWordSearch } = await load();

    expect(await loadWordSearch()).toBeDefined();
    await loadWordSearch();
    expect(es.calls).toBe(1);
  });

  it('searches as before when the index cannot be checked', async () => {
    es.getMapping = async () => {
      throw new Error('down');
    };
    const { loadWordSearch } = await load();

    expect(await loadWordSearch()).toBeUndefined();
    expect(es.warn).toHaveBeenCalledOnce();
  });
});
