/**
 * Offline reference benchmark and discrepancy-ledger check for the Japanese deconjugator.
 *
 * Downloads pinned commits of Yomitan, 10ten and J-UniMorph into `.deconjugator-ref-cache/` on first run, evaluates
 * `Deconjugator` against every case, and compares the resulting disagreements against the committed ledgers under
 * `tests/services/parser/ledgers/`.
 *
 * Usage:
 *   npm run deconjugator:eval                      # check against committed ledgers (exit 1 on drift)
 *   npm run deconjugator:eval -- --update          # rewrite ledgers after an intentional rule change
 *   npm run deconjugator:eval -- --offline         # fail if cache is missing instead of downloading
 *   npm run deconjugator:eval -- --source yomitan  # run a single reference suite
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Deconjugator } from '@app/services/parser/deconjugator';
import {
  diffLedger,
  evaluateJunimorph,
  evaluateTenten,
  evaluateYomitan,
  type SuiteResult,
} from './deconjugatorEval/evaluate';
import { extractJunimorphCases, extractTentenCases, extractYomitanCases } from './deconjugatorEval/extract';
import {
  ALL_SOURCE_NAMES,
  DEFAULT_CACHE_DIR,
  DEFAULT_LEDGER_DIR,
  loadReferenceSource,
  REFERENCE_SOURCES,
  type ReferenceSourceName,
} from './deconjugatorEval/sources';

interface CliOptions {
  update: boolean;
  offline: boolean;
  refresh: boolean;
  sources: ReferenceSourceName[];
}

function parseArgs(argv: readonly string[]): CliOptions {
  const update = argv.includes('--update') || process.env.UPDATE_LEDGERS === '1';
  const offline = argv.includes('--offline');
  const refresh = argv.includes('--refresh');

  const sourceFlagIdx = argv.indexOf('--source');
  let sources: ReferenceSourceName[] = [...ALL_SOURCE_NAMES];
  if (sourceFlagIdx !== -1) {
    const raw = argv[sourceFlagIdx + 1];
    if (!raw || !(raw in REFERENCE_SOURCES)) {
      throw new Error(`Invalid --source value "${raw ?? ''}". Expected one of: ${ALL_SOURCE_NAMES.join(', ')}`);
    }
    sources = [raw as ReferenceSourceName];
  }

  return { update, offline, refresh, sources };
}

async function runSuite(
  name: ReferenceSourceName,
  options: CliOptions,
  deconjugator: Deconjugator,
): Promise<SuiteResult> {
  const spec = REFERENCE_SOURCES[name];
  const { text } = await loadReferenceSource(spec, {
    cacheDir: DEFAULT_CACHE_DIR,
    offline: options.offline,
    refresh: options.refresh,
  });

  if (name === 'yomitan') return evaluateYomitan(spec, extractYomitanCases(text), deconjugator);
  if (name === 'tenten') return evaluateTenten(spec, extractTentenCases(text), deconjugator);
  return evaluateJunimorph(spec, extractJunimorphCases(text), deconjugator);
}

const MAX_DIFF_LINES_SHOWN = 25;

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const deconjugator = new Deconjugator({ maxCacheEntries: 20_000 });
  let hasDrift = false;

  mkdirSync(DEFAULT_LEDGER_DIR, { recursive: true });

  for (const name of options.sources) {
    const result = await runSuite(name, options, deconjugator);
    const { summary, spec, ledger } = result;
    const ledgerPath = join(DEFAULT_LEDGER_DIR, spec.ledgerFile);

    console.log(
      `${name.padEnd(10)} overall ${summary.passed}/${summary.total} | single-token ${summary.singleTokenPassed}/${summary.singleTokenTotal} | split-token ${summary.splitTokenPassed}/${summary.splitTokenTotal}`,
    );

    if (options.update) {
      const previous = existsSync(ledgerPath) ? readFileSync(ledgerPath, 'utf8') : '';
      writeFileSync(ledgerPath, ledger, 'utf8');
      if (previous) {
        const diff = diffLedger(previous, ledger);
        console.log(`  updated ${spec.ledgerFile} (+${diff.added.length} / -${diff.removed.length} entries)`);
      } else {
        console.log(`  created ${spec.ledgerFile} (${summary.failed} disagreements recorded)`);
      }
      continue;
    }

    if (!existsSync(ledgerPath)) {
      console.error(`  FAIL: ledger missing at ${ledgerPath}. Run with --update to create the baseline.`);
      hasDrift = true;
      continue;
    }

    const expected = readFileSync(ledgerPath, 'utf8');
    if (expected === ledger) {
      console.log(`  OK: matches ${spec.ledgerFile}`);
      continue;
    }

    hasDrift = true;
    const diff = diffLedger(expected, ledger);
    console.error(`  DRIFT in ${spec.ledgerFile}: +${diff.added.length} new / -${diff.removed.length} resolved`);
    for (const line of diff.added.slice(0, MAX_DIFF_LINES_SHOWN)) console.error(`    + ${line}`);
    if (diff.added.length > MAX_DIFF_LINES_SHOWN) {
      console.error(`    ... and ${diff.added.length - MAX_DIFF_LINES_SHOWN} more added`);
    }
    for (const line of diff.removed.slice(0, MAX_DIFF_LINES_SHOWN)) console.error(`    - ${line}`);
    if (diff.removed.length > MAX_DIFF_LINES_SHOWN) {
      console.error(`    ... and ${diff.removed.length - MAX_DIFF_LINES_SHOWN} more resolved`);
    }
  }

  if (hasDrift) {
    console.error('\nLedger drift detected. Review the diff and re-run with `--update` if the change is intended.');
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
