#!/usr/bin/env node
// Fail on Nuxt/Nitro auto-import collisions and unresolvable re-exports so shadowed symbols or types
// cannot silently pass typecheck and CI behind scrolling `nuxi prepare` warnings.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendRoot = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const nuxiBin = require.resolve('@nuxt/cli/cli');

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, 'g');
const AUTO_IMPORT_WARNING = /\bDuplicated imports\b|\[unimport\] failed to resolve\b/;

export function findAutoImportWarnings(output: string): string[] {
  const seen = new Set<string>();
  const warnings: string[] = [];

  for (const rawLine of output.split('\n')) {
    const line = rawLine.replace(ANSI_ESCAPE, '').trim();
    if (!line || !AUTO_IMPORT_WARNING.test(line)) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    warnings.push(line);
  }

  return warnings;
}

function main(): void {
  const result = spawnSync(process.execPath, [nuxiBin, 'prepare'], {
    cwd: frontendRoot,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });

  if (result.error) {
    console.error(`Failed to run nuxi prepare: ${result.error.message}`);
    process.exit(1);
  }

  const combinedOutput = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (result.status !== 0) {
    console.error(combinedOutput.trim());
    console.error(`nuxi prepare exited with code ${result.status}`);
    process.exit(result.status ?? 1);
  }

  const warnings = findAutoImportWarnings(combinedOutput);
  if (warnings.length > 0) {
    console.error(`Auto-import check FAILED: found ${warnings.length} unimport warning(s):\n`);
    for (const warning of warnings) {
      console.error(`  ${warning}`);
    }
    console.error(
      '\nGive each auto-imported symbol or type one definition across app/utils, app/composables, server/utils, and shared/utils.',
    );
    console.error(
      'Remove barrel re-exports (index.ts) or wildcard `export *` statements that collide with sibling modules or Nuxt module auto-imports, and import leaf modules directly.',
    );
    process.exit(1);
  }

  console.log('Auto-import check passed: no duplicate or unresolvable auto-imports');
}

const isEntrypoint = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isEntrypoint) {
  main();
}
