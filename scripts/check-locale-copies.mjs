#!/usr/bin/env node
/**
 * Fails when a locale gains a string that is still the English sentence. Key parity does not see it.
 *
 * c63e06d8 left 423 English copies across the other locales, af792f2f left 145, ca5287f0 12, and
 * c0243bb6 left mining.leeches.ankiOffline in English in id and pt-BR. The copies that were already
 * there are listed in frontend/i18n/english-copies.json; this check only fails on new ones, and on
 * entries that are translated now so the list only shrinks.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES = ['es', 'ja', 'id', 'pt-BR', 'zh-CN', 'zh-Hant'];
const SENTENCE = /[A-Za-z]{3,}\s+[A-Za-z]{3,}/;
const BASELINE = 'frontend/i18n/english-copies.json';

/**
 * @param {unknown} value
 * @param {string} prefix
 * @param {Record<string, string>} out
 * @returns {Record<string, string>}
 */
function flatten(value, prefix = '', out = {}) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else if (typeof value === 'string') {
    out[prefix] = value;
  }
  return out;
}

/**
 * @param {Record<string, Record<string, string>>} flat
 * @returns {Record<string, string[]>}
 */
export function englishCopies(flat) {
  /** @type {Record<string, string[]>} */
  const copies = {};
  const english = flat.en ?? {};
  for (const locale of LOCALES) {
    copies[locale] = Object.keys(english)
      .filter((key) => SENTENCE.test(english[key]) && flat[locale]?.[key] === english[key])
      .sort();
  }
  return copies;
}

/**
 * @param {Record<string, string[]>} copies
 * @param {Record<string, string[]>} baseline
 * @returns {string[]}
 */
export function compareToBaseline(copies, baseline) {
  /** @type {string[]} */
  const errors = [];
  for (const locale of LOCALES) {
    const known = new Set(baseline[locale] ?? []);
    const now = new Set(copies[locale] ?? []);
    for (const key of now) {
      if (!known.has(key)) {
        errors.push(
          `${locale}.json ${key} is the English string. Translate it in frontend/i18n/locales/${locale}.json, or add it to ${BASELINE} if it is a name that stays English.`,
        );
      }
    }
    for (const key of known) {
      if (!now.has(key)) {
        errors.push(`${locale}.json ${key} is no longer an English copy. Remove it from ${BASELINE}.`);
      }
    }
  }
  return errors;
}

/**
 * @param {string} root
 * @returns {Record<string, string[]>}
 */
export function readCopies(root) {
  /** @type {Record<string, Record<string, string>>} */
  const flat = {};
  for (const locale of ['en', ...LOCALES]) {
    flat[locale] = flatten(JSON.parse(readFileSync(join(root, `frontend/i18n/locales/${locale}.json`), 'utf8')));
  }
  return englishCopies(flat);
}

function main() {
  const args = process.argv.slice(2);
  const write = args.includes('--write-baseline');
  const root = resolve(args.find((arg) => !arg.startsWith('--')) ?? repoRoot);
  const copies = readCopies(root);
  if (write) {
    writeFileSync(join(root, BASELINE), `${JSON.stringify(copies, null, 2)}\n`);
    return;
  }
  const errors = compareToBaseline(copies, JSON.parse(readFileSync(join(root, BASELINE), 'utf8')));
  if (errors.length > 0) {
    console.error(`Locale English-copy check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log('Locale English-copy check passed: no new English strings in other locales');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
