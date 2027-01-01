import { createHash } from 'node:crypto';
import type { Client } from '@elastic/elasticsearch';
import type { DataSource } from 'typeorm';
import { isElasticsearchNotFound } from '@lib/elasticsearchErrors';
import { loadGrammarPoints, loadGrammarUnits } from '@app/services/grammar/loadPoints';
import { importGrammar } from '@app/services/grammar/store';
import { hasMissingSynopses } from '@app/services/media/synopsis';
import { hasMissingTags } from '@app/services/media/tags';
import { NAME_RULES_VERSION } from '@app/services/mediaNames/deduce';
import { pendingMediaNames } from '@app/services/mediaNames/refresh';
import { pendingEpisodeFigures } from '@app/services/media/episodeFigures';
import { pendingStoredFigures } from '@app/services/media/storedFigures';
import { type PendingVectorChanges, pendingVectorChanges } from '@app/services/media/similarity/rebuild';
import { logger } from '@config/log';
import type { RegistryEntry, Stamp, StampStore } from './sync';

/**
 * Every dataset the app derives from other data, in build order. `npm run data:sync` rebuilds what is out of date;
 * the release workflows run it after each deploy and local setup runs it last, so nobody has to remember a script.
 *
 * Changing how a dataset is built? Bump its `version`. Adding a dataset? Add it here, after what it depends on.
 * Rules for each one's commands: safe to rerun, and a failed run leaves the old data serving.
 */

export interface DerivedDataContext {
  ds: DataSource;
  es: Client;
  /** The search alias (`nadedb_<env>`). */
  index: string;
  /** The version the active parser writes into `Segment.parser_version`. */
  parserVersion: string;
}

const npm = (script: string, ...args: string[]): string[] =>
  args.length ? ['npm', 'run', script, '--', ...args] : ['npm', 'run', script];

async function exists(ds: DataSource, sql: string, params: unknown[] = []): Promise<boolean> {
  const [row]: Array<{ found: boolean }> = await ds.query(`SELECT EXISTS (${sql}) AS found`, params);
  return row?.found === true;
}

/** The index stamp lives in the index's own `_meta`, so a restored or rolled-back index carries its real version. */
export function indexStamps(es: Client, index: string): StampStore {
  return {
    async get() {
      try {
        const response = await es.indices.getMapping({ index });
        const meta = Object.values(response)[0]?.mappings?._meta?.derivedData as
          | { version?: unknown; builtAt?: unknown }
          | undefined;
        if (!meta || typeof meta.builtAt !== 'string') return null;
        return { version: String(meta.version), builtAt: new Date(meta.builtAt) };
      } catch (error) {
        if (isElasticsearchNotFound(error)) return null;
        throw error;
      }
    },
    async set(_name, stamp: Stamp) {
      await es.indices.putMapping({
        index,
        _meta: { derivedData: { version: stamp.version, builtAt: stamp.builtAt.toISOString() } },
      });
    },
  };
}

/**
 * Whether the words of the index (`wordIds`) were told apart before the word frequencies in use were counted. Frequency
 * decides between homographs in kana: without it, いる is 炒る (to roast) and not 居る. Compared with when the index was
 * created and not with its stamp, which an incremental sync moves forward without looking at the other sentences.
 */
async function indexPredatesFrequency({ ds, es, index }: DerivedDataContext): Promise<boolean> {
  const [row]: Array<{ at: Date | null }> = await ds.query(
    `SELECT max(imported_at) AS at FROM dict.source WHERE name = 'corpus-frequency'`,
  );
  if (!row?.at) return false;
  try {
    const settings = Object.values(await es.indices.getSettings({ index }))[0]?.settings;
    const createdAt = Number(settings?.index?.creation_date);
    return createdAt > 0 && createdAt < new Date(row.at).getTime();
  } catch (error) {
    if (isElasticsearchNotFound(error)) return false;
    throw error;
  }
}

async function grammarFiles() {
  const points = loadGrammarPoints();
  const units = loadGrammarUnits();
  return {
    points,
    units,
    hash: createHash('sha256').update(JSON.stringify({ points, units })).digest('hex').slice(0, 16),
  };
}

export const DERIVED_DATA: readonly RegistryEntry<DerivedDataContext>[] = [
  {
    // JMdict and the other dictionary sources, refreshed weekly by `dictionaryRefreshWorker` (and locally by
    // `dictionary:setup`). Only its import time matters here.
    name: 'dictionary',
    external: true,
    async builtAt({ ds }) {
      const [row]: Array<{ at: Date | null }> = await ds.query('SELECT max(imported_at) AS at FROM dict.source');
      return row?.at ?? null;
    },
  },
  {
    // Word frequency over every served sentence.
    name: 'word_frequency',
    version: 1,
    sources: ['app/services/dictionary/frequency.ts'],
    hasData: ({ ds }) => exists(ds, 'SELECT 1 FROM dict.frequency'),
    commands: () => [npm('dictionary:frequency')],
  },
  {
    // English → Japanese reverse search (`/search/eat` → 食べる), ranked by frequency.
    name: 'gloss_terms',
    version: 1,
    dependsOn: ['dictionary', 'word_frequency'],
    sources: ['app/services/dictionary/glossTerms.ts'],
    hasData: ({ ds }) => exists(ds, 'SELECT 1 FROM dict.gloss_term'),
    commands: () => [npm('dictionary:gloss-terms')],
  },
  {
    // Derivation families i+N counts as known (お約束 from 約束, 見れる from 見る).
    name: 'word_derivations',
    version: 1,
    dependsOn: ['dictionary'],
    sources: ['app/services/dictionary/derivations.ts'],
    hasData: ({ ds }) => exists(ds, 'SELECT 1 FROM dict.word_derivation'),
    commands: () => [npm('dictionary:derivations')],
  },
  {
    // Sentence tokens. The parser stamps each row with its version, so the data itself says what is stale.
    name: 'segment_tokens',
    async isStale({ ds, parserVersion }) {
      const stale = await exists(ds, 'SELECT 1 FROM "Segment" WHERE parser_version IS DISTINCT FROM $1', [
        parserVersion,
      ]);
      return stale ? `sentences parsed by a parser other than ${parserVersion}` : null;
    },
    commands: () => [npm('tokens:reparse', '--stale')],
  },
  {
    // How each title reads its names, found in its translations and applied to its sentences. After them, because it
    // changes words that grammar and the index read. Between releases the `jobs` role does it when a title gets new
    // sentences.
    name: 'media_names',
    version: async () => String(NAME_RULES_VERSION),
    dependsOn: ['segment_tokens'],
    hasData: ({ ds }) => exists(ds, 'SELECT 1 FROM "MediaNameBuild" WHERE built_at IS NOT NULL'),
    async isStale({ ds }) {
      const pending = await pendingMediaNames(ds);
      return pending.length > 0 ? `${pending.length} title(s) whose names were never looked for` : null;
    },
    commands: (_ctx, { full }) => [full ? npm('media:names', '--all') : npm('media:names')],
  },
  {
    // Grammar points from `app/services/grammar/points/` and the sentences tagged with them. The version is the
    // files' content, and tagging is incremental (only the points whose rule changed), unless the tokens changed.
    name: 'grammar',
    version: async () => (await grammarFiles()).hash,
    dependsOn: ['segment_tokens', 'media_names'],
    hasData: ({ ds }) => exists(ds, 'SELECT 1 FROM grammar.point'),
    async isStale({ ds }) {
      const untagged = await exists(ds, 'SELECT 1 FROM grammar.point WHERE tagged_hash IS DISTINCT FROM rule_hash');
      return untagged ? 'points whose rule changed since they were tagged' : null;
    },
    async commands({ ds }, { full, previousStamp }) {
      const { points, units } = await grammarFiles();
      const pending = await importGrammar(ds, points, units, { dryRun: true });
      const untagged = await exists(ds, 'SELECT 1 FROM grammar.point WHERE tagged_hash IS DISTINCT FROM rule_hash');
      const rulesChanged = untagged || pending.ruleChanged.length > 0 || pending.removed.length > 0;

      // Never built yet: full pass over all points and segments.
      if (!previousStamp) {
        return [npm('grammar:import'), npm('grammar:tag', '--all'), npm('grammar:sync-es')];
      }

      // Parser tokens updated: re-tag only rules whose YAML changed (if any) plus only the segments whose tokens
      // actually changed since `previousStamp.builtAt`.
      if (full) {
        const since = previousStamp.builtAt.toISOString();
        return [
          npm('grammar:import'),
          ...(rulesChanged ? [npm('grammar:tag')] : []),
          npm('grammar:tag', '--changed-since', since),
          ...(rulesChanged ? [npm('grammar:sync-es')] : [npm('grammar:sync-es', '--changed-since', since)]),
        ];
      }

      return [npm('grammar:import'), ...(rulesChanged ? [npm('grammar:tag'), npm('grammar:sync-es')] : [])];
    },
  },
  {
    // The search index. Bump when a document gains or changes a field older documents need (like `wordIds`):
    // adding the field to the mapping alone leaves every existing document without it.
    // When only `segment_tokens` or `media_names` is newer (same version), sync in place only the segments whose tokens
    // changed. A new count of word frequency, also one made by hand, can change the words of any sentence: that is a
    // full reindex.
    name: 'segment_index',
    version: 2,
    dependsOn: ['segment_tokens', 'media_names'],
    sources: [
      'app/services/search/SegmentDocument.ts',
      'app/services/search/segmentDocument',
      'config/elasticsearch-schema.json',
    ],
    async hasData({ es, index }) {
      try {
        return (await es.count({ index })).count > 0;
      } catch (error) {
        if (isElasticsearchNotFound(error)) return false;
        throw error;
      }
    },
    stamps: ({ es, index }) => indexStamps(es, index),
    isStale: async (ctx) =>
      (await indexPredatesFrequency(ctx)) ? 'words told apart before the current word frequency' : null,
    commands: async (ctx, { previousStamp, versionChanged }) =>
      !versionChanged && previousStamp && !(await indexPredatesFrequency(ctx))
        ? [npm('es:sync-changed', '--since', previousStamp.builtAt.toISOString())]
        : [npm('es:reindex', '--allow-prod-destructive')],
  },
  {
    // Each title's words, characters, sentence length, composite difficulty (1-10), speaking speed (1-10) and duration.
    name: 'title_stats',
    version: 4,
    dependsOn: ['segment_index'],
    sources: ['scripts/backfill-media-stats.ts'],
    hasData: ({ ds }) => exists(ds, 'SELECT 1 FROM "Media" WHERE word_count IS NOT NULL'),
    commands: () => [
      ['node', '--env-file-if-exists=.env', '--import', 'tsx', 'scripts/backfill-media-stats.ts', '--write'],
    ],
  },
  {
    // Title synopses from the catalogues their ids point to. New titles get theirs on create; this catches the rest
    // (titles from before, or created while a catalogue was down).
    name: 'media_synopsis',
    isStale: async ({ ds }) => ((await hasMissingSynopses(ds)) ? 'titles without a synopsis' : null),
    commands: () => [npm('media:synopses')],
  },
  {
    // Spoiler-free descriptive tags from AniList (rank >= 60) and Audnexus.
    name: 'media_tags',
    isStale: async ({ ds }) => ((await hasMissingTags(ds)) ? 'titles without tags' : null),
    commands: () => [npm('media:tags')],
  },
  {
    // Every episode's figures per title (speech time, words, coverage estimates, difficulty, thumbnail), stored so the
    // title page reads them instead of aggregating on each visit. Between releases the `jobs` role refreshes a title
    // after its sentences are indexed, and every title nightly.
    name: 'episode_figures',
    dependsOn: ['segment_index', 'word_frequency'],
    async isStale({ ds }) {
      const pending = await pendingEpisodeFigures(ds);
      return pending.length > 0 ? `${pending.length} title(s) without current episode figures` : null;
    },
    commands: () => [npm('media:episode-figures')],
  },
  {
    // Each title's grammar counts, reference vocabulary charts and words (to order the catalogue by a reader's
    // coverage), and its sentences for the deck builder, stored so a visit reads them instead of querying Elasticsearch
    // (`app/services/media/storedFigures.ts`). Refreshed between releases like the episode figures.
    name: 'title_figures',
    dependsOn: ['segment_index', 'word_frequency', 'grammar'],
    async isStale({ ds }) {
      const pending = await pendingStoredFigures(ds);
      return pending.length > 0 ? `${pending.length} title(s) without current stored figures` : null;
    },
    commands: () => [npm('media:title-figures')],
  },
  {
    // Precomputed similar-media pairs (Nanahoshi-style multilingual embeddings + IDF genres/tags + script vocab +
    // studio + co-occurrence). The vectors live in Elasticsearch (`<index>_media_vectors`); only changed titles are embedded.
    // Between releases the `jobs` role rebuilds when a title is added, reindexed, edited or deleted.
    name: 'media_similarity',
    version: 3,
    dependsOn: ['title_stats', 'media_synopsis', 'media_tags'],
    sources: ['app/services/media/similarity'],
    hasData: ({ ds }) => exists(ds, 'SELECT 1 FROM "MediaSimilarity"'),
    async isStale({ ds, es, index }) {
      let pending: PendingVectorChanges;
      try {
        pending = await pendingVectorChanges(ds, es, index);
      } catch (error) {
        // An unreachable or forbidden vector index cannot say; the rebuild itself falls back to structured scoring.
        logger.warn({ err: error }, 'Could not read the title vector index; not judging media_similarity stale');
        return null;
      }
      const reasons = [
        pending.missing && `${pending.missing} title(s) without a vector`,
        pending.stale && `${pending.stale} title(s) whose text changed`,
        pending.orphaned && `${pending.orphaned} vector(s) of removed titles`,
      ].filter(Boolean);
      return reasons.length > 0 ? reasons.join(', ') : null;
    },
    commands: () => [npm('media:similar')],
  },
];

/** Stamps in Postgres (`DerivedData`), for every dataset but the index. */
export function databaseStamps(ds: DataSource): StampStore {
  return {
    async get(name) {
      const [row]: Array<{ version: string; built_at: Date }> = await ds.query(
        'SELECT version, built_at FROM "DerivedData" WHERE name = $1',
        [name],
      );
      return row ? { version: row.version, builtAt: new Date(row.built_at) } : null;
    },
    async set(name, stamp) {
      await ds.query(
        `INSERT INTO "DerivedData" (name, version, built_at) VALUES ($1, $2, $3)
         ON CONFLICT (name) DO UPDATE SET version = excluded.version, built_at = excluded.built_at`,
        [name, stamp.version, stamp.builtAt],
      );
    },
  };
}
