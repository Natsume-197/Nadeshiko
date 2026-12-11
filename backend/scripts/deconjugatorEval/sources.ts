import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type ReferenceSourceName = 'yomitan' | 'tenten' | 'junimorph';

export interface ReferenceSourceSpec {
  readonly name: ReferenceSourceName;
  readonly repo: string;
  readonly commit: string;
  readonly path: string;
  readonly ledgerFile: string;
}

/**
 * Pinned external morphological and deinflection test suites, downloaded on demand into an untracked local cache
 * directory so no third-party test corpus is committed into the repository.
 */
export const REFERENCE_SOURCES: Readonly<Record<ReferenceSourceName, ReferenceSourceSpec>> = {
  yomitan: {
    name: 'yomitan',
    repo: 'yomidevs/yomitan',
    commit: 'a169a10e0f92094f4845a4730068561b184d3273',
    path: 'test/language/japanese-transforms.test.js',
    ledgerFile: 'yomitan.txt',
  },
  tenten: {
    name: 'tenten',
    repo: 'birchill/10ten-ja-reader',
    commit: 'd69c09ce6e34a28e28a0216dfbf15dbac0213e7d',
    path: 'src/background/deinflect.test.ts',
    ledgerFile: 'tenten.txt',
  },
  junimorph: {
    name: 'junimorph',
    repo: 'unimorph/jpn',
    commit: 'ef6d7bf780d177d4b0802568cff45a76056396e5',
    path: 'jpn',
    ledgerFile: 'junimorph.txt',
  },
};

export const ALL_SOURCE_NAMES: readonly ReferenceSourceName[] = ['yomitan', 'tenten', 'junimorph'];

const moduleDir = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CACHE_DIR = resolve(moduleDir, '..', '.deconjugator-ref-cache');
export const DEFAULT_LEDGER_DIR = resolve(moduleDir, '..', '..', 'tests', 'services', 'parser', 'ledgers');

export function sourceRawUrl(spec: ReferenceSourceSpec): string {
  return `https://raw.githubusercontent.com/${spec.repo}/${spec.commit}/${spec.path}`;
}

export function sourceCachePath(spec: ReferenceSourceSpec, cacheDir = DEFAULT_CACHE_DIR): string {
  const shortSha = spec.commit.slice(0, 12);
  const fileName = spec.path.split('/').at(-1) ?? spec.name;
  return join(cacheDir, `${spec.name}-${shortSha}`, fileName);
}

export interface LoadSourceOptions {
  cacheDir?: string;
  offline?: boolean;
  refresh?: boolean;
}

/** Reads a pinned reference file from the local cache, fetching it from GitHub once unless `--offline` is set. */
export async function loadReferenceSource(
  spec: ReferenceSourceSpec,
  options: LoadSourceOptions = {},
): Promise<{ text: string; cached: boolean; cachePath: string }> {
  const cachePath = sourceCachePath(spec, options.cacheDir);
  if (!options.refresh && existsSync(cachePath)) {
    return { text: readFileSync(cachePath, 'utf8'), cached: true, cachePath };
  }
  if (options.offline) {
    throw new Error(
      `Reference cache missing for ${spec.name} (${cachePath}). Run without --offline once to populate it.`,
    );
  }

  const url = sourceRawUrl(spec);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download ${spec.name} from ${url}: HTTP ${response.status} ${response.statusText}`);
  }
  const text = await response.text();
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, text, 'utf8');
  return { text, cached: false, cachePath };
}
