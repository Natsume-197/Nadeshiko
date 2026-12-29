import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from '@elastic/elasticsearch';
import { DERIVED_DATA, type DerivedDataContext, databaseStamps, indexStamps } from '@app/services/derivedData/registry';
import type { BuildReason, DerivedDataset, RegistryEntry } from '@app/services/derivedData/sync';
import { validateRegistry } from '@app/services/derivedData/sync';
import { CategoryType, Media } from '@app/models/Media';
import { SegmentStorage } from '@app/models/Segment';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { episodeFiguresKey } from '@app/services/media/episodeFigures';

const importGrammar = vi.hoisted(() => vi.fn());
vi.mock('@app/services/grammar/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/grammar/store')>()),
  importGrammar,
}));

setupTestSuite();

const backendRoot = fileURLToPath(new URL('../../../', import.meta.url));
const scripts = Object.keys(
  (JSON.parse(readFileSync(`${backendRoot}package.json`, 'utf8')) as { scripts: Record<string, string> }).scripts,
);

const notFound = Object.assign(new Error('index_not_found_exception'), { meta: { statusCode: 404 } });
const unavailable = Object.assign(new Error('cluster unavailable'), { meta: { statusCode: 503 } });

function fakeEs(over: Record<string, unknown> = {}) {
  const es = {
    count: vi.fn(async () => ({ count: 0 })),
    indices: {
      getMapping: vi.fn(async () => ({})),
      getSettings: vi.fn(async () => ({})),
      putMapping: vi.fn(async () => ({ acknowledged: true })),
    },
    ...over,
  };
  return es as typeof es & Client;
}

function context(es = fakeEs()): DerivedDataContext {
  return { ds: TestDataSource, es, index: 'nadedb_test', parserVersion: 'parser-test-1' };
}

function dataset(name: string): DerivedDataset<DerivedDataContext> {
  const entry = DERIVED_DATA.find((candidate) => candidate.name === name);
  if (!entry || 'external' in entry) throw new Error(`no derived dataset named ${name}`);
  return entry;
}

const neverBuilt: BuildReason = { reasons: ['never built'], full: true, previousStamp: null, versionChanged: true };
const lastBuild = { version: '1', builtAt: new Date('2026-12-01T00:00:00.000Z') };
const afterNewTokens: BuildReason = {
  reasons: ['segment_tokens'],
  full: true,
  previousStamp: lastBuild,
  versionChanged: false,
};
const afterNewFiles: BuildReason = {
  reasons: ['version'],
  full: false,
  previousStamp: lastBuild,
  versionChanged: true,
};

beforeEach(() => {
  importGrammar.mockReset();
  importGrammar.mockResolvedValue({ ruleChanged: [], removed: [] });
});

describe('DERIVED_DATA', () => {
  it('declares every dataset once, after what it depends on', () => {
    expect(() => validateRegistry(DERIVED_DATA as readonly RegistryEntry<DerivedDataContext>[])).not.toThrow();
  });

  it('lists only source paths that exist, so a rename cannot hide a needed version bump', () => {
    const sources: string[] = [];
    for (const entry of DERIVED_DATA) {
      if (!('external' in entry)) sources.push(...(entry.sources ?? []));
    }
    expect(sources.filter((source) => !existsSync(`${backendRoot}${source}`))).toEqual([]);
  });

  it('rebuilds with npm scripts the backend defines and files that exist', async () => {
    const commands: string[][] = [];
    for (const entry of DERIVED_DATA) {
      if ('external' in entry) continue;
      commands.push(...(await entry.commands(context(), neverBuilt)));
    }

    expect(commands).not.toEqual([]);
    for (const command of commands) {
      if (command[0] === 'npm') {
        expect(command.slice(0, 2)).toEqual(['npm', 'run']);
        expect(scripts).toContain(command[2]);
      } else {
        expect(command[0]).toBe('node');
        const file = command.find((part) => part.endsWith('.ts'));
        expect(file && existsSync(`${backendRoot}${file}`)).toBe(true);
      }
    }
  });

  it('answers every data and staleness check against the real schema', async () => {
    const ctx = context();
    for (const entry of DERIVED_DATA) {
      if ('external' in entry) {
        const builtAt = await entry.builtAt(ctx);
        expect(builtAt === null || builtAt instanceof Date).toBe(true);
        continue;
      }
      if (entry.hasData) expect(typeof (await entry.hasData(ctx))).toBe('boolean');
      if (entry.isStale) {
        const stale = await entry.isStale(ctx);
        expect(stale === null || typeof stale === 'string').toBe(true);
      }
    }
  });

  it('calls sentences parsed by another parser stale, and names the parser', async () => {
    const tokens = dataset('segment_tokens');
    await TestDataSource.query('UPDATE "Segment" SET parser_version = $1', ['parser-test-1']);
    expect(await tokens.isStale!(context())).toBeNull();

    const other = { ...context(), parserVersion: 'parser-test-2' };
    const hasSentences = await TestDataSource.query<Array<{ found: boolean }>>(
      'SELECT EXISTS (SELECT 1 FROM "Segment") AS found',
    );
    expect(await tokens.isStale!(other)).toBe(
      hasSentences[0]?.found ? 'sentences parsed by a parser other than parser-test-2' : null,
    );
  });

  it('notices similar-title pairs once they are written', async () => {
    const similarity = dataset('media_similarity');
    await TestDataSource.query('DELETE FROM "MediaSimilarity"');
    expect(await similarity.hasData!(context())).toBe(false);
  });
});

describe('media_similarity dataset', () => {
  const similarity = dataset('media_similarity');

  it('is stale while a titled work has no vector, naming how many', async () => {
    await TestDataSource.query('UPDATE "Media" SET num_segments = 0');
    await Media.create({
      nameJa: 'ベクトル',
      nameRomaji: 'vector-less',
      nameEn: 'vector-less',
      slug: 'vector-less',
      airingFormat: 'TV',
      airingStatus: 'FINISHED',
      genres: ['Drama'],
      storage: SegmentStorage.R2,
      startDate: '2024-01-01',
      category: CategoryType.ANIME,
      version: '1.0',
      hashSalt: 'salt-vector-less',
      seasonName: 'WINTER',
      seasonYear: 2024,
      storageBasePath: 'media/vector-less',
      segmentCount: 10,
    }).save();
    const es = fakeEs({ search: vi.fn(async () => ({ hits: { hits: [] } })) });

    expect(await similarity.isStale!(context(es))).toBe('1 title(s) without a vector');
  });

  it('does not judge when the vector index cannot be read', async () => {
    const es = fakeEs({ search: vi.fn(async () => Promise.reject(unavailable)) });

    expect(await similarity.isStale!(context(es))).toBeNull();
  });
});

describe('episode_figures dataset', () => {
  const figures = dataset('episode_figures');

  it('is stale while a title lacks current figures, naming how many, and fresh once all have them', async () => {
    await TestDataSource.query('DELETE FROM "MediaEpisodeFigures"');
    await Media.create({
      nameJa: '図',
      nameRomaji: 'figure-less',
      nameEn: 'figure-less',
      slug: 'figure-less',
      airingFormat: 'TV',
      airingStatus: 'FINISHED',
      genres: ['Drama'],
      storage: SegmentStorage.R2,
      startDate: '2024-01-01',
      category: CategoryType.ANIME,
      version: '1.0',
      hashSalt: 'salt-figure-less',
      seasonName: 'WINTER',
      seasonYear: 2024,
      storageBasePath: 'media/figure-less',
      segmentCount: 10,
    }).save();
    const [{ count }] = await TestDataSource.query<Array<{ count: string }>>('SELECT count(*) FROM "Media"');
    expect(await figures.isStale!(context())).toBe(`${count} title(s) without current episode figures`);

    await TestDataSource.query(
      `INSERT INTO "MediaEpisodeFigures" (media_id, episodes, figures_key) SELECT id, '[]'::jsonb, $1 FROM "Media"`,
      [await episodeFiguresKey(TestDataSource)],
    );
    expect(await figures.isStale!(context())).toBeNull();
  });
});

describe('media_names dataset', () => {
  const names = dataset('media_names');

  it('is stale while a title was never looked at, and then only looks at those', async () => {
    await TestDataSource.query('DELETE FROM "MediaNameBuild"');
    const [{ count }] = await TestDataSource.query<Array<{ count: string }>>('SELECT count(*) FROM "Media"');
    expect(await names.isStale!(context())).toBe(
      Number(count) > 0 ? `${count} title(s) whose names were never looked for` : null,
    );
    expect(await names.commands(context(), { ...neverBuilt, full: false })).toEqual([['npm', 'run', 'media:names']]);
  });

  it('looks at every title again after new tokens, before grammar and the index read them', async () => {
    expect(await names.commands(context(), afterNewTokens)).toEqual([['npm', 'run', 'media:names', '--', '--all']]);
    expect(dataset('grammar').dependsOn).toContain('media_names');
    expect(dataset('segment_index').dependsOn).toContain('media_names');
  });
});

describe('title_figures dataset', () => {
  const figures = dataset('title_figures');

  it('is stale while a title lacks its stored figures, naming how many', async () => {
    await TestDataSource.query('DELETE FROM "MediaStoredFigures"');
    await Media.create({
      nameJa: '図表',
      nameRomaji: 'stored-figure-less',
      nameEn: 'stored-figure-less',
      slug: 'stored-figure-less',
      airingFormat: 'TV',
      airingStatus: 'FINISHED',
      genres: ['Drama'],
      storage: SegmentStorage.R2,
      startDate: '2024-01-01',
      category: CategoryType.ANIME,
      version: '1.0',
      hashSalt: 'salt-stored-figure-less',
      seasonName: 'WINTER',
      seasonYear: 2024,
      storageBasePath: 'media/stored-figure-less',
      segmentCount: 10,
    }).save();
    const [{ count }] = await TestDataSource.query<Array<{ count: string }>>('SELECT count(*) FROM "Media"');

    expect(await figures.isStale!(context())).toBe(`${count} title(s) without current stored figures`);
  });
});

describe('grammar dataset', () => {
  const grammar = dataset('grammar');

  it('versions itself by the content of the grammar files', async () => {
    const version = grammar.version as (ctx: DerivedDataContext) => Promise<string>;
    const first = await version(context());
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(await version(context())).toBe(first);
  });

  it('imports, tags every sentence and syncs the index the first time', async () => {
    expect(await grammar.commands(context(), neverBuilt)).toEqual([
      ['npm', 'run', 'grammar:import'],
      ['npm', 'run', 'grammar:tag', '--', '--all'],
      ['npm', 'run', 'grammar:sync-es'],
    ]);
    expect(importGrammar).toHaveBeenCalledWith(TestDataSource, expect.any(Array), expect.any(Array), { dryRun: true });
  });

  it('after new tokens, re-tags only the sentences that changed when no rule changed', async () => {
    await TestDataSource.query('UPDATE grammar.point SET tagged_hash = rule_hash');
    const reason = afterNewTokens;

    expect(await grammar.commands(context(), reason)).toEqual([
      ['npm', 'run', 'grammar:import'],
      ['npm', 'run', 'grammar:tag', '--', '--changed-since', '2026-12-01T00:00:00.000Z'],
      ['npm', 'run', 'grammar:sync-es', '--', '--changed-since', '2026-12-01T00:00:00.000Z'],
    ]);
  });

  it('after new tokens and a changed rule, re-tags that rule everywhere too', async () => {
    await TestDataSource.query('UPDATE grammar.point SET tagged_hash = rule_hash');
    importGrammar.mockResolvedValue({ ruleChanged: ['te-iru'], removed: [] });
    const reason = afterNewTokens;

    expect(await grammar.commands(context(), reason)).toEqual([
      ['npm', 'run', 'grammar:import'],
      ['npm', 'run', 'grammar:tag'],
      ['npm', 'run', 'grammar:tag', '--', '--changed-since', '2026-12-01T00:00:00.000Z'],
      ['npm', 'run', 'grammar:sync-es'],
    ]);
  });

  it('only imports when the files changed without changing any rule', async () => {
    await TestDataSource.query('UPDATE grammar.point SET tagged_hash = rule_hash');
    const reason = afterNewFiles;

    expect(await grammar.commands(context(), reason)).toEqual([['npm', 'run', 'grammar:import']]);
    expect(await grammar.isStale!(context())).toBeNull();
  });

  it('tags and syncs when a point was removed', async () => {
    await TestDataSource.query('UPDATE grammar.point SET tagged_hash = rule_hash');
    importGrammar.mockResolvedValue({ ruleChanged: [], removed: ['old-point'] });
    const reason = afterNewFiles;

    expect(await grammar.commands(context(), reason)).toEqual([
      ['npm', 'run', 'grammar:import'],
      ['npm', 'run', 'grammar:tag'],
      ['npm', 'run', 'grammar:sync-es'],
    ]);
  });
});

describe('segment_index dataset', () => {
  const segmentIndex = dataset('segment_index');

  it('syncs only the changed sentences when just the tokens are newer', async () => {
    const reason = afterNewTokens;
    expect(await segmentIndex.commands(context(), reason)).toEqual([
      ['npm', 'run', 'es:sync-changed', '--', '--since', '2026-12-01T00:00:00.000Z'],
    ]);
  });

  it('reindexes when its own version changed or it was never built', async () => {
    const reason: BuildReason = { reasons: ['version'], full: true, previousStamp: lastBuild, versionChanged: true };
    expect(await segmentIndex.commands(context(), reason)).toEqual([
      ['npm', 'run', 'es:reindex', '--', '--allow-prod-destructive'],
    ]);
    expect(await segmentIndex.commands(context(), neverBuilt)).toEqual([
      ['npm', 'run', 'es:reindex', '--', '--allow-prod-destructive'],
    ]);
  });

  it('reindexes everything when the word frequencies were counted after the index was made', async () => {
    const countedAt = (when: string) =>
      TestDataSource.query(
        `INSERT INTO dict.source (name, version, imported_at) VALUES ('corpus-frequency', 'test', $1)
         ON CONFLICT (name) DO UPDATE SET imported_at = excluded.imported_at`,
        [when],
      );
    const es = fakeEs();
    es.indices.getSettings.mockResolvedValue({
      nadedb_test_v3: { settings: { index: { creation_date: String(Date.parse('2026-12-22T03:16:29Z')) } } },
    } as never);

    await countedAt('2026-12-22T03:49:57Z');
    expect(await segmentIndex.isStale!(context(es))).toBe('words told apart before the current word frequency');
    // Even if an incremental sync has moved its stamp forward since.
    expect(await segmentIndex.commands(context(es), afterNewTokens)).toEqual([
      ['npm', 'run', 'es:reindex', '--', '--allow-prod-destructive'],
    ]);

    await countedAt('2026-12-22T03:00:00Z');
    expect(await segmentIndex.isStale!(context(es))).toBeNull();
  });

  it('does not call an index that does not exist stale, but does not hide an outage', async () => {
    await TestDataSource.query(
      `INSERT INTO dict.source (name, version) VALUES ('corpus-frequency', 'test') ON CONFLICT (name) DO NOTHING`,
    );
    const missing = fakeEs();
    missing.indices.getSettings.mockRejectedValue(notFound);
    expect(await segmentIndex.isStale!(context(missing))).toBeNull();

    const down = fakeEs();
    down.indices.getSettings.mockRejectedValue(unavailable);
    await expect(segmentIndex.isStale!(context(down))).rejects.toBe(unavailable);
  });

  it('has data only when the index holds documents', async () => {
    expect(await segmentIndex.hasData!(context(fakeEs({ count: vi.fn(async () => ({ count: 3 })) })))).toBe(true);
    expect(await segmentIndex.hasData!(context(fakeEs({ count: vi.fn(async () => ({ count: 0 })) })))).toBe(false);
  });

  it('has no data when the index does not exist, but does not hide an outage', async () => {
    const missing = fakeEs({
      count: vi.fn(async () => {
        throw notFound;
      }),
    });
    const down = fakeEs({
      count: vi.fn(async () => {
        throw unavailable;
      }),
    });

    expect(await segmentIndex.hasData!(context(missing))).toBe(false);
    await expect(segmentIndex.hasData!(context(down))).rejects.toBe(unavailable);
  });

  it('keeps its stamp in the index mapping', () => {
    const es = fakeEs();
    const store = segmentIndex.stamps!(context(es));
    expect(store).toEqual({ get: expect.any(Function), set: expect.any(Function) });
  });
});

describe('indexStamps', () => {
  it('reads the stamp from the index mapping metadata', async () => {
    const es = fakeEs();
    es.indices.getMapping.mockResolvedValue({
      nadedb_test_v3: { mappings: { _meta: { derivedData: { version: 4, builtAt: '2026-12-01T00:00:00.000Z' } } } },
    } as never);

    expect(await indexStamps(es, 'nadedb_test').get('segment_index')).toEqual({
      version: '4',
      builtAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(es.indices.getMapping).toHaveBeenCalledWith({ index: 'nadedb_test' });
  });

  it('has no stamp for an index built before stamps, or one that does not exist', async () => {
    const unstamped = fakeEs();
    unstamped.indices.getMapping.mockResolvedValue({ nadedb_test_v3: { mappings: {} } } as never);
    expect(await indexStamps(unstamped, 'nadedb_test').get('segment_index')).toBeNull();

    const missing = fakeEs();
    missing.indices.getMapping.mockRejectedValue(notFound);
    expect(await indexStamps(missing, 'nadedb_test').get('segment_index')).toBeNull();
  });

  it('does not take an outage for a missing stamp', async () => {
    const down = fakeEs();
    down.indices.getMapping.mockRejectedValue(unavailable);
    await expect(indexStamps(down, 'nadedb_test').get('segment_index')).rejects.toBe(unavailable);
  });

  it('writes the stamp into the index mapping metadata', async () => {
    const es = fakeEs();
    await indexStamps(es, 'nadedb_test').set('segment_index', {
      version: '5',
      builtAt: new Date('2026-12-20T10:00:00.000Z'),
    });
    expect(es.indices.putMapping).toHaveBeenCalledWith({
      index: 'nadedb_test',
      _meta: { derivedData: { version: '5', builtAt: '2026-12-20T10:00:00.000Z' } },
    });
  });
});

describe('databaseStamps', () => {
  it('has no stamp for a dataset never built, and keeps the latest one written', async () => {
    const store = databaseStamps(TestDataSource);
    expect(await store.get('registry-test-dataset')).toBeNull();

    await store.set('registry-test-dataset', { version: '1', builtAt: new Date('2026-12-01T00:00:00.000Z') });
    await store.set('registry-test-dataset', { version: '2', builtAt: new Date('2026-12-02T00:00:00.000Z') });

    expect(await store.get('registry-test-dataset')).toEqual({
      version: '2',
      builtAt: new Date('2026-12-02T00:00:00.000Z'),
    });
  });
});
