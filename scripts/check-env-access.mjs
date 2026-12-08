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
 * Product features are always on. A schema key or config/process.env read named *_ENABLED,
 * *_DISABLED, *_HIDDEN, or *_BETA_OPEN is a feature toggle and fails, unless it is in
 * OPERATIONAL_TOGGLES with a reason. d2daa875 still had SMART_SEARCH_ENABLED and
 * USER_DICTIONARIES_ENABLED in backend/config/config.ts.
 *
 * Fix a raw process.env read by adding the variable to backend/config/config.ts or
 * frontend/config/env.ts. Fix a feature toggle by deleting it and keeping the feature on.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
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
 * Operational switches. The string is why this is not a product on/off flag.
 * Cluster size, ports, URLs, secrets, and log level do not use these suffixes.
 */
export const OPERATIONAL_TOGGLES = new Map([
  [
    'DICTIONARY_REFRESH_ENABLED',
    'Weekly upstream dictionary ingest. Off until the host has the disk. Not a reader-facing feature.',
  ],
  [
    'LIFECYCLE_EMAILS_ENABLED',
    'Outbound mail dry-run. Staging stays off so a deploy cannot email readers. Delivery safety, not a product gate.',
  ],
  [
    'NADESHIKO_POSTHOG_DISABLED',
    'The sitemap publisher must not report fixture errors to PostHog. Telemetry for that process, not a product gate.',
  ],
]);

const SCHEMA_FILES = new Set(['backend/config/config.ts', 'frontend/config/env.ts']);
const IDENT = /[A-Z][A-Z0-9_]*/;
const TOGGLE_NAME = /^[A-Z][A-Z0-9_]*_(?:ENABLED|DISABLED|HIDDEN|BETA_OPEN)$/;
const SCHEMA_KEY = new RegExp(String.raw`^\s*(${IDENT.source})\s*:`);
const TOGGLE_READ = new RegExp(String.raw`(?:process\.env(?:\??\.|\[\s*['"])|config\.)(${IDENT.source})\b`, 'g');
const FEATURE_TREES = ['backend/app', 'frontend/server', 'backend/config', 'frontend/config'];

/**
 * Schema keys count only in the config modules (`keys: true`). Everywhere else, only
 * `process.env.NAME` and `config.NAME` count, so an API code such as `KEY_DISABLED:` is not a toggle.
 *
 * @param {string} source
 * @param {{ keys?: boolean }} [options]
 * @returns {string[]}
 */
export function featureToggleNames(source, options = {}) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  /** @type {Set<string>} */
  const names = new Set();
  for (const line of code.split('\n')) {
    if (options.keys) {
      const key = line.match(SCHEMA_KEY);
      if (key?.[1] && TOGGLE_NAME.test(key[1])) names.add(key[1]);
    }
    TOGGLE_READ.lastIndex = 0;
    for (const match of line.matchAll(TOGGLE_READ)) {
      if (match[1] && TOGGLE_NAME.test(match[1])) names.add(match[1]);
    }
  }
  return [...names];
}

/**
 * @param {string} source
 * @param {{ keys?: boolean }} [options]
 * @returns {string[]}
 */
export function disallowedFeatureToggles(source, options = {}) {
  return featureToggleNames(source, options).filter((name) => !OPERATIONAL_TOGGLES.has(name));
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findFeatureToggles(root) {
  /** @type {string[]} */
  const errors = [];
  for (const tree of FEATURE_TREES) {
    for (const file of walk(join(root, tree))) {
      if (/\.(test|spec)\.[jt]sx?$/.test(file)) continue;
      // Forward slashes, as ALLOWED and SCHEMA_FILES write them; Windows gives backslashes.
      const rel = relative(root, file).split(sep).join('/');
      for (const name of disallowedFeatureToggles(readFileSync(file, 'utf8'), { keys: SCHEMA_FILES.has(rel) })) {
        errors.push(
          `${rel}: \`${name}\` is an env feature toggle. Delete it and keep the feature on. ` +
            'SMART_SEARCH_ENABLED and USER_DICTIONARIES_ENABLED were still schema keys on d2daa875; ' +
            '9007da37 read SMART_SEARCH_ENABLED from process.env and left comprehension search off. ' +
            'An operational switch (disk, outbound-mail dry-run, telemetry) belongs in OPERATIONAL_TOGGLES in scripts/check-env-access.mjs with a reason.',
        );
      }
    }
  }
  return errors;
}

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
      // Forward slashes, as ALLOWED and SCHEMA_FILES write them; Windows gives backslashes.
      const rel = relative(root, file).split(sep).join('/');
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
  const errors = [...findEnvBypass(root), ...findFeatureToggles(root)];
  if (errors.length > 0) {
    console.error(`Env access check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Env access check passed: runtime config comes from the schema, with no product feature toggles');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
