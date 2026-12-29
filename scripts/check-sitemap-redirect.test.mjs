import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  e2eAssertsSitemap301,
  findSitemapRedirectDrift,
  nitroConfigKeeps301,
  snapshotServesSitemapXml,
} from './check-sitemap-redirect.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the snapshot mapping and the e2e that followed /sitemap.xml', () => {
  assert.equal(
    snapshotServesSitemapXml("if (path === '/sitemap.xml' || path === '/sitemap_index.xml') return path.slice(1);"),
    true,
  );
  assert.equal(snapshotServesSitemapXml("if (path === '/sitemap_index.xml') return 'sitemap_index.xml';"), false);
  assert.equal(
    nitroConfigKeeps301(`
    'nitro:config'(nitroConfig) {
      nitroConfig.routeRules['/sitemap.xml'] = {
        redirect: { to: '/sitemap_index.xml', statusCode: 301 },
      };
    }`),
    true,
  );
  assert.equal(
    e2eAssertsSitemap301("const response = await request.get('/sitemap.xml');\nexpect(response.status()).toBe(200);"),
    false,
  );
  assert.equal(
    e2eAssertsSitemap301(
      "const response = await request.get('/sitemap.xml', { maxRedirects: 0 });\nexpect(response.status()).toBe(301);",
    ),
    true,
  );
});

test('the working tree keeps /sitemap.xml as a 301', () => {
  assert.deepEqual(findSitemapRedirectDrift(repoRoot), []);
});
