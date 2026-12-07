import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Docker builds `npm ci` from a context that has no `.git` (see .dockerignore),
// and several of them do not pass `--ignore-scripts`. GitHub Actions sets CI.
// Either one means there is no hook to install; exiting before lefthook runs
// keeps those builds from failing on `lefthook install`.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.CI || !existsSync(join(root, '.git'))) {
  process.exit(0);
}

const bin = join(root, 'node_modules', '.bin', 'lefthook');
if (!existsSync(bin)) {
  console.error('lefthook is not installed. Run npm install at the repository root.');
  process.exit(1);
}

try {
  execFileSync(bin, ['install'], { cwd: root, stdio: 'inherit' });
} catch (error) {
  const status = error && typeof error === 'object' && 'status' in error ? error.status : 1;
  process.exit(typeof status === 'number' ? status : 1);
}
