#!/usr/bin/env node
/**
 * Runtime code reads configuration from its schema, not from process.env at the call site.
 *
 * SMART_SEARCH_ENABLED was introduced as `process.env.SMART_SEARCH_ENABLED === 'true'` in
 * comprehensionFilter.ts (9007da37), so a typo never failed boot and the feature stayed off.
 * NADESHIKO_POSTHOG_DISABLED was then patched into the Nitro error handler the same way (d5a6a15b)
 * instead of into frontend/config/env.ts. NODE_ENV and VITEST are the test runner, not app config,
 * and only the files listed below may read them.
 *
 * Fix: add the variable to backend/config/config.ts or frontend/config/env.ts and import that module.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Relative path → env names that file may still read. Every other process.env is a failure. */
const ALLOWED = new Map([
  ['backend/app/mailers/letterOpener.ts', new Set(['NODE_ENV', 'VITEST'])],
  ['frontend/server/utils/logger.ts', new Set(['NODE_ENV'])],
]);

const TREES = ['backend/app', 'frontend/server'];
const ENV_READ = /process\.env(?:\??\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\])?/g;

/**
 * @param {string} source
 * @param {ReadonlySet<string>} allowed
 * @returns {{ name: string | null, line: string }[]}
 */
export function disallowedEnvReads(source, allowed) {
  /** @type {{ name: string | null, line: string }[]} */
  const hits = [];
  for (const raw of source.split('\n')) {
    const line = raw
      .replace(/\/\/.*$/, '')
      .replace(/^\s*\*.*$/, '')
      .replace(/^\s*\/\*.*\*\/\s*$/, '');
    ENV_READ.lastIndex = 0;
    for (const match of line.matchAll(ENV_READ)) {
      const name = match[1] ?? match[2] ?? null;
      if (name !== null && allowed.has(name)) continue;
      hits.push({ name, line: raw.trim() });
    }
  }
  return hits;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findEnvBypass(root) {
  /** @type {string[]} */
  const errors = [];
  for (const tree of TREES) {
    for (const file of walk(join(root, tree))) {
      if (/\.(test|spec)\.[jt]sx?$/.test(file)) continue;
      const rel = relative(root, file);
      const allowed = ALLOWED.get(rel) ?? new Set();
      for (const hit of disallowedEnvReads(readFileSync(file, 'utf8'), allowed)) {
        const where = hit.name === null ? 'reads process.env without a name' : `reads process.env.${hit.name}`;
        errors.push(
          `${rel}: \`${hit.line}\` ${where}. Add it to backend/config/config.ts or frontend/config/env.ts and import that module. ` +
            'SMART_SEARCH_ENABLED skipped the schema (9007da37) and NADESHIKO_POSTHOG_DISABLED was patched into the error handler the same way (d5a6a15b).',
        );
      }
    }
  }
  return errors;
}

/**
 * @param {string} dir
 * @returns {Generator<string>}
 */
function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === 'generated' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(ts|vue|mts|js|mjs)$/.test(entry)) yield path;
  }
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findEnvBypass(root);
  if (errors.length > 0) {
    console.error(`Env access check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Env access check passed: runtime config comes from the schema');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
