/**
 * Warn when a derived dataset's builder changed but its version did not.
 *
 * `npm run data:sync` rebuilds a dataset after a deploy only when its `version` in
 * `backend/app/services/derivedData/registry.ts` changes (or a dependency was rebuilt). Each dataset lists the
 * `sources` that build it; when one of those changes in the push and the version stays the same, the new code would
 * serve old data until someone remembers to rebuild it, which is how prod ran Smart Search without `wordIds` on 92% of
 * the index. Only a warning: a refactor or a comment does not need a rebuild.
 *
 *   node scripts/check-derived-versions.mjs [base]     # base defaults to origin/main
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REGISTRY = 'backend/app/services/derivedData/registry.ts';
const SOURCE_ROOT = 'backend/';

/** `{ name, version, sources }` for each dataset declared with a numeric version. */
export function parseRegistry(source) {
  const datasets = [];
  const blocks = source.split(/\n\s*name: '/).slice(1);
  for (const block of blocks) {
    const name = block.slice(0, block.indexOf("'"));
    const version = block.match(/\n\s*version: (\d+),/)?.[1];
    const sourcesList = block.match(/\n\s*sources: \[([^\]]*)\]/)?.[1];
    if (!version || !sourcesList) continue;
    const sources = [...sourcesList.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    datasets.push({ name, version: Number(version), sources });
  }
  return datasets;
}

/** Datasets whose sources changed while their version stayed the same. */
export function unbumped(before, after, changedFiles) {
  const previous = new Map(before.map((dataset) => [dataset.name, dataset.version]));
  return after.filter((dataset) => {
    if (!previous.has(dataset.name) || previous.get(dataset.name) !== dataset.version) return false;
    return dataset.sources.some((source) =>
      changedFiles.some((file) => file === SOURCE_ROOT + source || file.startsWith(`${SOURCE_ROOT}${source}/`)),
    );
  });
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function main() {
  const base = process.argv[2] || 'origin/main';
  let before;
  let changed;
  try {
    before = parseRegistry(git('show', `${base}:${REGISTRY}`));
    changed = git('diff', '--name-only', `${base}...HEAD`).split('\n').filter(Boolean);
  } catch {
    return; // No base to compare with (first push of the registry, shallow clone): nothing to say.
  }
  const after = parseRegistry(git('show', `HEAD:${REGISTRY}`));
  for (const dataset of unbumped(before, after, changed)) {
    console.warn(
      `warning: ${dataset.name} is built by files this push changes, but its version is still ${dataset.version}. ` +
        `If the data it builds changes, bump it in ${REGISTRY} so data:sync rebuilds it after the deploy.`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
