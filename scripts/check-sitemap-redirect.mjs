#!/usr/bin/env node
/**
 * `/sitemap.xml` is a permanent 301 to `/sitemap_index.xml`.
 *
 * #786 put that redirect in snapshot middleware. #787 moved it to `nitro:config` because
 * `@nuxtjs/sitemap` overwrites `routeRules['/sitemap.xml']` with a 307. Snapshot publication still
 * writes `sitemap.xml`, and `sitemapSnapshotFile` still mapped `/sitemap.xml` to that file, so a
 * reader worker with a snapshot dir could answer 200. Production e2e follows redirects and expects
 * 200, so a 307 or a snapshot body would stay green.
 *
 * Fix: keep the 301 in `nitro:config`, do not serve `/sitemap.xml` from the snapshot, and assert
 * the 301 in e2e without following redirects.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const NUXT = 'frontend/nuxt.config.ts';
export const SNAPSHOT = 'frontend/server/utils/sitemapSnapshot.ts';
export const E2E = 'frontend/e2e/specs/feeds.spec.ts';

/**
 * @param {string} source
 * @returns {boolean}
 */
export function snapshotServesSitemapXml(source) {
  return /path === ['"]\/sitemap\.xml['"]/.test(source);
}

/**
 * @param {string} source
 * @returns {boolean}
 */
export function nitroConfigKeeps301(source) {
  return (
    /['"]nitro:config['"]/.test(source) &&
    /routeRules\[['"]\/sitemap\.xml['"]\]\s*=\s*\{[\s\S]*?statusCode:\s*301/.test(source)
  );
}

/**
 * @param {string} source
 * @returns {boolean}
 */
export function e2eAssertsSitemap301(source) {
  return /maxRedirects:\s*0/.test(source) && /status\(\)\)\.toBe\(301\)/.test(source);
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findSitemapRedirectDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const nuxt = readFileSync(join(root, NUXT), 'utf8');
  const snapshot = readFileSync(join(root, SNAPSHOT), 'utf8');
  const e2e = readFileSync(join(root, E2E), 'utf8');
  if (!nitroConfigKeeps301(nuxt)) {
    errors.push(
      `${NUXT} must re-apply a 301 from /sitemap.xml to /sitemap_index.xml in nitro:config. @nuxtjs/sitemap overwrites routeRules with a 307.`,
    );
  }
  if (snapshotServesSitemapXml(snapshot)) {
    errors.push(
      `${SNAPSHOT} maps /sitemap.xml to a snapshot body. Leave that path to the 301; serving sitemap.xml as 200 hides a missing redirect.`,
    );
  }
  if (!e2eAssertsSitemap301(e2e)) {
    errors.push(
      `${E2E} must request /sitemap.xml with maxRedirects: 0 and expect 301. Following the redirect hides a 307 or a snapshot 200.`,
    );
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findSitemapRedirectDrift(root);
  if (errors.length > 0) {
    console.error(`Sitemap redirect check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Sitemap redirect check passed: /sitemap.xml is a 301, not a snapshot body');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
