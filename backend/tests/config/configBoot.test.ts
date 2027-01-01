import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '../..');
const configModulePath = path.join(backendRoot, 'config', 'config.ts');
const tsxImportUrl = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

const MINIMAL_DOTENV = [
  'ENVIRONMENT=local',
  'PORT=5000',
  'UUID_NAMESPACE=6ba7b810-9dad-11d1-80b4-00c04fd430c8',
  'R2_BASE_URL=https://cdn.example.com',
  'POSTGRES_HOST=dotenv-host',
  'POSTGRES_PORT=5432',
  'POSTGRES_USER=nadeshiko',
  'POSTGRES_PASSWORD=secret',
  'POSTGRES_DB=nadeshiko_local',
  'ELASTICSEARCH_HOST=http://localhost:9200',
  'ELASTICSEARCH_USER=elastic',
  'ELASTICSEARCH_PASSWORD=secret',
  'ELASTICSEARCH_INDEX=nadedb_local',
  'BETTER_AUTH_SECRET=test-secret-value',
  'BASE_URL=http://localhost:5000',
  'USERNAME_API_NADEDB=admin',
  'EMAIL_API_NADEDB=admin@example.com',
  'API_KEY_MASTER=master-key',
  'MAIL_FROM_EMAIL=noreply@example.com',
  'MAIL_FROM_NAME=Nadeshiko',
].join('\n');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('@config/config dotenv bootstrap', () => {
  it('loads .env before validating envSchema while preserving caller env overrides', () => {
    const workDir = mkdtempSync(path.join(tmpdir(), 'nadeshiko-config-boot-'));
    tempDirs.push(workDir);
    writeFileSync(path.join(workDir, '.env'), `${MINIMAL_DOTENV}\n`, 'utf8');

    // Simulates scripts/remote-db.sh: caller exports only tunnel overrides without `--env-file` or prior `@config/boot`.
    const script = [
      `import { config } from ${JSON.stringify(configModulePath)};`,
      'console.log(JSON.stringify({',
      '  host: config.POSTGRES_HOST,',
      '  port: config.POSTGRES_PORT,',
      '  db: config.POSTGRES_DB,',
      '  env: config.ENVIRONMENT,',
      '}));',
    ].join('\n');

    const stdout = execFileSync(process.execPath, ['--import', tsxImportUrl, '--input-type=module', '-e', script], {
      cwd: workDir,
      env: {
        PATH: process.env.PATH,
        POSTGRES_HOST: '127.0.0.1',
        POSTGRES_PORT: '55432',
      },
      encoding: 'utf8',
    });

    expect(JSON.parse(stdout.trim())).toEqual({
      host: '127.0.0.1',
      port: 55432,
      db: 'nadeshiko_local',
      env: 'local',
    });
  });
});

describe('the address of the word model', () => {
  const MODEL = 'someone--nadeshiko-word-model-reader-read';
  async function read(url: string): Promise<string> {
    vi.stubEnv('WORD_MODEL_URL', url);
    vi.resetModules();
    return (await import('@config/config')).config.WORD_MODEL_URL;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each(['', `https://${MODEL}.modal.run`, `https://${MODEL}.us-east.modal.run`])('can be "%s"', async (url) => {
    expect(await read(url)).toBe(url);
  });

  it.each([
    `http://${MODEL}.modal.run`,
    `https://${MODEL}.modal.run.example.com`,
    `https://example.com/${MODEL}.modal.run`,
    'https://notmodal.run',
  ])('cannot be "%s", where the key would go to someone else', async (url) => {
    await expect(read(url)).rejects.toThrow('WORD_MODEL_URL');
  });
});
