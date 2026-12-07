import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('./install-git-hooks.mjs', import.meta.url));
const directories = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'nadeshiko-hooks-'));
  directories.push(directory);
  mkdirSync(join(directory, 'scripts'));
  copyFileSync(source, join(directory, 'scripts', 'install-git-hooks.mjs'));
  return directory;
}

function run(directory, env) {
  return spawnSync(process.execPath, [join(directory, 'scripts', 'install-git-hooks.mjs')], {
    cwd: directory,
    env: { ...env, PATH: process.env.PATH },
    encoding: 'utf8',
  });
}

test('skips hook install when CI is set', () => {
  const directory = fixture();
  spawnSync('git', ['init'], { cwd: directory });
  const log = join(directory, 'called');
  const binDir = join(directory, 'node_modules', '.bin');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(join(binDir, 'lefthook'), `#!/bin/sh\necho called > ${JSON.stringify(log)}\n`, { mode: 0o755 });

  const result = run(directory, { CI: 'true' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(existsSync(log), false);
});

test('skips hook install when the checkout has no .git', () => {
  const directory = fixture();
  const result = run(directory, {});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
});

test('runs lefthook install in a git checkout outside CI', () => {
  const directory = fixture();
  spawnSync('git', ['init'], { cwd: directory });
  const log = join(directory, 'called');
  const binDir = join(directory, 'node_modules', '.bin');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(join(binDir, 'lefthook'), `#!/bin/sh\necho "$@" > ${JSON.stringify(log)}\n`, { mode: 0o755 });
  chmodSync(join(binDir, 'lefthook'), 0o755);

  const result = run(directory, {});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(log, 'utf8').trim(), 'install');
});
