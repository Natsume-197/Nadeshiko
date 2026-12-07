#!/usr/bin/env node
/**
 * Product surfaces are always on. An env boolean must not enable, disable, or hide one.
 *
 * 96a57536 reads two of these beside the schema:
 *   process.env.SMART_SEARCH_ENABLED === 'true'   (comprehensionFilter.ts, 9007da37)
 *   process.env.SMART_SEARCH_BETA_OPEN === 'true' (quota.ts)
 * A typo left Smart Search off, and the beta flag handed i+0..i+3 to every logged-in reader.
 *
 * Names matching *_ENABLED, *_BETA_OPEN, *_HIDDEN, or *_DISABLED fail when they appear as a
 * config-schema boolean or a process.env read (or an assignment in an env example). Operational
 * settings are listed below with why they are not a product gate.
 *
 * Allowlist:
 * - DICTIONARY_REFRESH_ENABLED: weekly upstream dictionary import (~1.9 GB). The worker no-ops
 *   when this is off. It does not hide a page.
 * - USER_DICTIONARIES_ENABLED: custom-dictionary storage. The endpoints 404 and the import worker
 *   stays down until R2 is configured, and boot refuses the flag outside local without the bucket.
 *   That is a deploy capability, not a product switch for a surface that should always be on.
 * - LIFECYCLE_EMAILS_ENABLED: dry-run for outbound lifecycle mail. Off means the sweep reports
 *   what it would send and sends nothing.
 * - NADESHIKO_POSTHOG_DISABLED: telemetry kill switch for production-mode fixtures.
 * - OTEL_SDK_DISABLED: OpenTelemetry kill switch for one-off sitemap scripts.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const ALLOWLIST = new Set([
  'DICTIONARY_REFRESH_ENABLED',
  'USER_DICTIONARIES_ENABLED',
  'LIFECYCLE_EMAILS_ENABLED',
  'NADESHIKO_POSTHOG_DISABLED',
  'OTEL_SDK_DISABLED',
]);

const NAME = '[A-Z][A-Z0-9_]*(?:_ENABLED|_BETA_OPEN|_HIDDEN|_DISABLED)';
const ENV_READ = new RegExp(String.raw`process\.env\??\.\[?(["']?)(${NAME})\1\]?`, 'g');
const SCHEMA_KEY = new RegExp(String.raw`^\s*(${NAME})\s*:\s*(?:booleanString|z\.boolean\b)`, 'gm');
const ENV_ASSIGN = new RegExp(String.raw`^\s*(${NAME})\s*=`, 'gm');

/**
 * @param {string} source
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/, '').replace(/^\s*#.*/, ''))
    .join('\n');
}

/**
 * @param {string} source
 * @param {'schema' | 'env' | 'example'} kind
 * @returns {string[]}
 */
export function featureToggleNames(source, kind) {
  const text = stripComments(source);
  const re = kind === 'schema' ? SCHEMA_KEY : kind === 'example' ? ENV_ASSIGN : ENV_READ;
  re.lastIndex = 0;
  /** @type {string[]} */
  const names = [];
  for (const match of text.matchAll(re)) names.push(match[kind === 'env' ? 2 : 1]);
  return names;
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
    if (
      entry === 'node_modules' ||
      entry === 'generated' ||
      entry === '.nuxt' ||
      entry === 'dist' ||
      entry === 'coverage' ||
      entry === '.output' ||
      entry.startsWith('.')
    ) {
      continue;
    }
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) yield* walk(path);
    else if (
      /\.(ts|vue|js|mjs|yml|yaml|md)$/.test(entry) &&
      !/\.(test|spec)\.[jt]sx?$/.test(entry) &&
      !/\.test\.mjs$/.test(entry)
    )
      yield path;
  }
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findFeatureToggles(root) {
  /** @type {string[]} */
  const errors = [];
  const roots = ['backend', 'frontend', 'packages', 'scripts', 'discord'].map((dir) => join(root, dir));
  for (const dir of roots) {
    for (const file of walk(dir)) {
      const rel = relative(root, file);
      const kind = rel.endsWith('backend/config/config.ts') ? 'schema' : 'env';
      const source = readFileSync(file, 'utf8');
      const names =
        kind === 'schema'
          ? [...featureToggleNames(source, 'schema'), ...featureToggleNames(source, 'env')]
          : featureToggleNames(source, 'env');
      for (const name of names) {
        if (ALLOWLIST.has(name)) continue;
        errors.push(
          `${rel}: ${name} is an env feature toggle. Product surfaces stay on; delete the flag. ` +
            'SMART_SEARCH_ENABLED (9007da37) and SMART_SEARCH_BETA_OPEN (96a57536) were the copies of this.',
        );
      }
    }
  }
  for (const example of ['backend/.env.example', 'frontend/.env.example']) {
    const path = join(root, example);
    let source;
    try {
      source = readFileSync(path, 'utf8');
    } catch {
      continue;
    }
    for (const name of featureToggleNames(source, 'example')) {
      if (ALLOWLIST.has(name)) continue;
      errors.push(`${example}: ${name} is an env feature toggle. Remove it from the example.`);
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findFeatureToggles(root);
  if (errors.length > 0) {
    console.error(`Feature-toggle check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Feature-toggle check passed: no env flag enables, disables, or hides a product surface');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
