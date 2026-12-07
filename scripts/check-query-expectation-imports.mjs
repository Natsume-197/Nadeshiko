// SegmentQuery*.test.ts, filterRegistry.test.ts, and queryNegation.test.ts assert
// Elasticsearch DSL. Importing a CONSTANT_CASE production value (a weight, a
// missing-sort sentinel) and expecting it back does not prove the clause was built.
// SegmentQuery.mediaScoreWeights.test.ts writes 0.35 and 1.15 as literals instead.
//
// Fix: delete the constant import and write the clause you expect.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const QUERY_TEST_FILES = [
  'backend/tests/services/search/segmentDocument/SegmentQuery.test.ts',
  'backend/tests/services/search/segmentDocument/SegmentQuery.contains.test.ts',
  'backend/tests/services/search/segmentDocument/SegmentQuery.mediaScoreWeights.test.ts',
  'backend/tests/services/search/segmentDocument/SegmentQuery.multilingual.test.ts',
  'backend/tests/services/search/segmentDocument/filterRegistry.test.ts',
  'backend/tests/services/search/segmentDocument/queryNegation.test.ts',
];

/**
 * @param {string} source
 * @returns {string[]} CONSTANT_CASE names value-imported from application code
 */
export function importedConstants(source) {
  const withoutTypeImports = source.replace(/^import\s+type\b[^;]*;/gm, '');
  /** @type {string[]} */
  const names = [];
  const re = /^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/gm;
  for (const match of withoutTypeImports.matchAll(re)) {
    const from = match[2];
    if (!from.startsWith('@app/') && !from.startsWith('@lib/') && !from.startsWith('.')) continue;
    const brace = match[1].match(/\{([^}]*)\}/);
    if (!brace) continue;
    for (const part of brace[1].split(',')) {
      const piece = part.trim();
      if (!piece || piece.startsWith('type ')) continue;
      const name = piece.split(/\s+as\s+/)[0].trim();
      if (/^[A-Z][A-Z0-9_]+$/.test(name)) names.push(name);
    }
  }
  return names;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findQueryExpectationImports(root) {
  /** @type {string[]} */
  const errors = [];
  for (const rel of QUERY_TEST_FILES) {
    for (const name of importedConstants(readFileSync(join(root, rel), 'utf8'))) {
      errors.push(
        `${rel} imports ${name}. Write the expected Elasticsearch clause as a literal, the way SegmentQuery.mediaScoreWeights.test.ts writes 0.35 and 1.15. An imported constant cannot prove the clause was emitted.`,
      );
    }
  }
  return errors;
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = findQueryExpectationImports(root);
  if (errors.length > 0) {
    console.error(`Query expectation check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Query expectation check passed: DSL tests do not import production constants');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
