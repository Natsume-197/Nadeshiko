import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { ratchetCoverageThreshold } from '../scripts/coverageThresholds.mjs';

const resolveFromRoot = (relativePath: string) => fileURLToPath(new URL(relativePath, import.meta.url));

// Files that use Postgres or Elasticsearch: each process has its own copies of both (`copyServices.ts`). The others run
// without either, also on a machine that has none: `withoutServices.ts` fails a file that tries to connect from there.
const SERVICE_HELPERS = /setupTestSuite|TestDataSource|esFixtures|searchSetup/;
const ALSO_NEED_SERVICES = [
  'tests/config/application.test.ts',
  'tests/config/auth.test.ts',
  'tests/config/routes.test.ts',
  'tests/controllers/searchLanguageRequests.test.ts',
  'tests/db/accountDeletion.test.ts',
  'tests/mailers/welcomeEmailHook.test.ts',
  'tests/services/search/SegmentDocument.errorPaths.test.ts',
  'tests/services/search/SegmentDocument.reportedContent.test.ts',
];
const filesWithServices = [
  ...globSync('tests/**/*.test.ts', { cwd: resolveFromRoot('.') })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => SERVICE_HELPERS.test(readFileSync(resolveFromRoot(file), 'utf8'))),
  ...ALSO_NEED_SERVICES,
];

export default defineConfig({
  resolve: {
    // Mirrors `compilerOptions.paths` in tsconfig.json. Kept as explicit
    // entries rather than a tsconfig-paths plugin so there is one obvious place
    // to look when an import fails to resolve. `config/` is matched after
    // `@config/` because an alias list is applied in order.
    alias: [
      { find: /^@app\//, replacement: resolveFromRoot('./app/') },
      { find: /^@config\//, replacement: resolveFromRoot('./config/') },
      { find: /^@db\//, replacement: resolveFromRoot('./db/') },
      { find: /^@lib\//, replacement: resolveFromRoot('./lib/') },
      { find: /^generated\//, replacement: resolveFromRoot('./generated/') },
      { find: /^config\//, replacement: resolveFromRoot('./config/') },
    ],
  },
  test: {
    environment: 'node',
    pool: 'forks',
    // The same for both projects, which then run at the same time.
    maxWorkers: 4,
    // Setup files load `.env.test`/matchers before test imports, because config validates environment at import time.
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts'],
          exclude: filesWithServices,
          setupFiles: ['./tests/helpers/withoutServices.ts', './tests/helpers/matchers.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'services',
          include: filesWithServices,
          globalSetup: './tests/helpers/copyServices.ts',
          setupFiles: ['./tests/helpers/useCopies.ts', './tests/helpers/matchers.ts'],
        },
      },
    ],
    // Do not set `bail` globally: it hides unrelated failures as skips. Use `vitest --bail=1` only while iterating on
    // one failure.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    teardownTimeout: 30_000,
    coverage: {
      provider: 'v8',
      // Keep `text-summary` for CI and `html` for local inspection; unused coverage formats only add ignored files.
      reporter: ['text-summary', 'html'],
      // Coverage thresholds are one point under the last measured integer. `autoUpdate` raises them and does not
      // lower them. `include` makes unimported source part of the denominator.
      // `autoUpdate` rewrites this file only when a full local run measures above a
      // threshold. The function never returns a lower number. CI evaluates it to
      // false, so a pull request cannot rewrite the config.
      thresholds: {
        autoUpdate: process.env.CI ? false : ratchetCoverageThreshold,
        lines: 89,
        functions: 88,
        branches: 79,
        statements: 87,
      },
      // Explicit `include` prevents Vitest from reporting only imported files, which would flatter coverage.
      include: ['app/**/*.ts', 'lib/**/*.ts', 'config/**/*.ts'],
      exclude: ['**/*.test.ts', 'db/migrations/**', 'generated/**', 'tests/fixtures/**', 'tests/helpers/**'],
    },
  },
});
