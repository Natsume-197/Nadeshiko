import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vitest/config';
import { ratchetCoverageThreshold } from '../scripts/coverageThresholds.mjs';

// Replace Nuxt build-time import.meta flags in both node and happy-dom tests. Vite define does not reliably
// reach happy-dom, silently leaving components in server mode. This plugin compiles the app layer as client;
// SSR-only branches require real Nuxt/Playwright verification.
function importMetaFlags(): Plugin {
  return {
    name: 'nadeshiko:import-meta-flags',
    enforce: 'pre',
    transform(code) {
      if (!code.includes('import.meta.client') && !code.includes('import.meta.server')) return null;
      return code.replaceAll('import.meta.client', 'true').replaceAll('import.meta.server', 'false');
    },
  };
}

const NEED_A_PROCESS = [
  // `structuredClone` returns objects of the outer context, which `toEqual` tells apart.
  'app/utils/cardHealthCache.test.ts',
  // `process.chdir()` does not exist in a worker thread.
  'server/plugins/assetArchive.plugin.test.ts',
  'server/plugins/latestBuildManifest.plugin.test.ts',
];

export default defineConfig({
  // Vite matches aliases in order; keep the project-root ~~ before the srcDir ~ alias.
  resolve: {
    alias: {
      // Stub #app so unit tests do not depend on generated .nuxt artifacts.
      '#app': fileURLToPath(new URL('./test/nuxt-app-stub.ts', import.meta.url)),
      '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
      '~~': fileURLToPath(new URL('.', import.meta.url)),
      '~': fileURLToPath(new URL('./app', import.meta.url)),
      '@': fileURLToPath(new URL('./app', import.meta.url)),
    },
  },
  // `/assets/...` in a template is a public file served by Nuxt, which leaves absolute URLs alone. Without the same
  // setting the plugin turns them into imports of `/assets/...` from the filesystem root: harmless on Linux, but on
  // Windows `file:///assets/...` has no drive and the whole test file fails to load.
  plugins: [vue({ template: { transformAssetUrls: { includeAbsolute: false } } }), importMetaFlags()],
  test: {
    // As many as the cores: with one for each thread the suite is slower and takes twice the memory.
    maxWorkers: 4,
    // A `vm` worker keeps memory of the files it has run, and with coverage also their counts, so it starts again at
    // this limit. Vitest reads it only here, not in a project.
    vmMemoryLimit: '350MB',
    projects: [
      {
        extends: true,
        test: {
          name: 'vm',
          include: ['app/**/*.test.ts', 'server/**/*.test.ts', 'shared/**/*.test.ts', 'modules/**/*.test.ts'],
          exclude: ['app/**/*.nuxt.test.ts', 'server/**/*.nuxt.test.ts', ...NEED_A_PROCESS],
          // A new VM context for each file in a worker that stays, instead of a new process: half the time.
          pool: 'vmThreads',
        },
      },
      { extends: true, test: { name: 'process', include: NEED_A_PROCESS, pool: 'forks' } },
    ],
    // Some tests move a clock of hours by the second, which with coverage takes most of the usual 5 seconds.
    testTimeout: 15_000,
    // Keep non-component tests in node; component tests opt in with @vitest-environment happy-dom.
    environment: 'node',
    setupFiles: ['./test/setup.ts'],
    // The styles of these reach the page of a test, which checks that one does not undo the other.
    css: { include: [/\/components\/study\/(new\/Shows|source\/Bar)\.vue/] },
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html'],
      // Measure all source, not only imported files. The global gate includes Vue; the TypeScript gate prevents
      // regressions in logic from hiding behind component volume. These thresholds are a ratchet, not a target.
      // SSR-only branches are unreachable under importMetaFlags and need Playwright coverage.
      // `autoUpdate` rewrites this file only when a full local run measures above a
      // threshold. The function never returns a lower number. CI evaluates it to
      // false, so a pull request cannot rewrite the config.
      thresholds: {
        autoUpdate: process.env.CI ? false : ratchetCoverageThreshold,
        lines: 75,
        functions: 67,
        branches: 66,
        statements: 73,
        '{app,server,shared}/**/*.ts': { lines: 83, functions: 82, branches: 77, statements: 82 },
      },
      include: ['app/**/*.{ts,vue}', 'server/**/*.ts', 'shared/**/*.ts'],
      exclude: ['**/*.test.ts', 'server/utils/generated/**', 'config/**', 'scripts/**', 'modules/**'],
    },
  },
});
