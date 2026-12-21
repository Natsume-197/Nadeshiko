#!/usr/bin/env node
/**
 * Fails on English text written straight into alt, aria-label, title or placeholder in a Vue template: screen readers
 * and search engines read it in every locale. af792f2f moved fourteen of these into the locale files, and seven were
 * still there afterwards.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const ATTRIBUTE =
  /(?<![:\w-])(alt|aria-label|title|placeholder)="([^"]*)"|:(alt|aria-label|title|placeholder)="`([^`]*)`"/g;
const ENGLISH = /^[A-Za-z][a-z]*(?:[ '-][A-Za-z]+)+/;

/**
 * @param {string} path
 * @param {string} source
 * @returns {string[]}
 */
export function englishAttributes(path, source) {
  const start = source.indexOf('<template');
  if (start < 0) return [];
  /** @type {string[]} */
  const errors = [];
  for (const match of source.slice(start).matchAll(ATTRIBUTE)) {
    const attribute = match[1] ?? match[3];
    const value = match[2] ?? match[4] ?? '';
    if (!ENGLISH.test(value)) continue;
    const line = source.slice(0, start + (match.index ?? 0)).split('\n').length;
    errors.push(`${path}:${line} ${attribute} is English text. Bind it to a locale key: :${attribute}="$t('…')".`);
  }
  return errors;
}

/**
 * @param {string} dir
 * @param {string[]} out
 * @returns {string[]}
 */
function vueFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) vueFiles(path, out);
    else if (entry.endsWith('.vue')) out.push(path);
  }
  return out;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findEnglishAttributes(root) {
  return vueFiles(join(root, 'frontend/app')).flatMap((path) =>
    englishAttributes(relative(root, path).split('\\').join('/'), readFileSync(path, 'utf8')),
  );
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findEnglishAttributes(root);
  if (errors.length > 0) {
    console.error(`English attribute check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log('English attribute check passed: alt, aria-label, title and placeholder text comes from the locales');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
