import '@config/boot';
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppDataSource as db } from '@config/database';
import { claimModelBatch, failModelBatch, modelLock, saveModelBatch } from '@app/services/admin/modelQueue';
import { resetWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { runWithDatabase } from './lib/runWithDatabase';

const root = resolve(process.env.MODEL_DIR || '/opt/nadeshiko/v1');
const python = process.env.MODEL_PYTHON || resolve(root, '.venv/bin/python');
const script = resolve('scripts/score_v1.py');

// Yield between batches when Linux reports widespread memory stalls.
// A host without PSI still has the service CPU and memory limits.
async function underPressure() {
  try {
    const psi = await readFile('/proc/pressure/memory', 'utf8');
    return Number(/^full avg10=([0-9.]+)/m.exec(psi)?.[1]) >= 5;
  } catch {
    return false;
  }
}

function startModel() {
  // Pass no database credentials, application secrets or network configuration.
  const child = spawn(python, ['-I', '-B', script, root], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      LANG: 'C.UTF-8',
      OMP_NUM_THREADS: '1',
      MKL_NUM_THREADS: '1',
      OPENBLAS_NUM_THREADS: '1',
      TOKENIZERS_PARALLELISM: 'false',
      HF_HUB_OFFLINE: '1',
      HF_HOME: '/tmp/nadeshiko-model-cache',
    },
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.on('error', () => child.stdout.destroy());
  child.stdin.on('error', () => child.kill('SIGKILL'));
  return {
    stop: () => child.kill('SIGKILL'),
    async score(data: unknown) {
      const timeout = setTimeout(() => child.kill('SIGKILL'), 15 * 60_000);
      try {
        child.stdin.write(`${JSON.stringify(data)}\n`);
        const line = await lines.next();
        if (line.done) throw new Error('V1 exited before completing the batch');
        return JSON.parse(line.value) as unknown;
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

runWithDatabase('model:server', async () => {
  setPriority(0, 15);
  accessSync(python, constants.X_OK);
  for (const file of [
    'model.py',
    'predict_v1.py',
    'data/v1.pt',
    'data/dict8.json',
    'data/dict_exam.json',
    'names_v9/chars.json',
    'names_v9/names.json',
    'base/tokenizer.json',
    'shape310/config.json',
  ])
    accessSync(resolve(root, file), constants.R_OK);
  accessSync(script, constants.R_OK);
  db.setOptions({
    extra: { max: 4, min: 0, options: '-c jit=off -c max_parallel_workers_per_gather=0 -c lock_timeout=5000' },
  });
  await db.initialize();
  const session = db.createQueryRunner();
  await session.connect();
  let model: ReturnType<typeof startModel> | undefined;
  let stopping = false;
  const shutdown = () => {
    stopping = true;
    model?.stop();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  try {
    const [lock] = await session.query('SELECT pg_try_advisory_lock($1::bigint) acquired', [modelLock]);
    if (!lock.acquired) throw new Error('Local inference is already running');
    // Only the lock holder may recover unfinished batches after a restart.
    await session.query(
      `UPDATE "WordModelJob" SET status='queued',ticket=NULL,lease_until=NULL WHERE status='running'`,
    );
    console.info('Local V1 queue ready');
    let paused = false;
    while (!stopping) {
      if (await underPressure()) {
        if (!paused) console.warn('Pausing analysis while the host is under memory pressure');
        paused = true;
        model?.stop();
        model = undefined;
        resetWordAttributionLookup();
        await sleep(5000);
        continue;
      }
      if (paused) console.info('Resuming local analysis');
      paused = false;
      const batch = await claimModelBatch(session.manager);
      if (!batch) {
        resetWordAttributionLookup();
        model?.stop();
        model = undefined;
        await sleep(5000);
        continue;
      }
      if ('error' in batch) {
        console.error('Cannot prepare job', batch.job, batch.error);
        await sleep(2000);
        continue;
      }
      try {
        model ??= startModel();
        const scores = await model.score({ items: batch.items, dictionary: batch.dictionary });
        await saveModelBatch(session.manager, batch.ticket, scores);
      } catch (error) {
        if (stopping) break;
        console.error('Local analysis failed', batch.job, error);
        model?.stop();
        model = undefined;
        await failModelBatch(session.manager, batch.ticket);
        await sleep(5000);
      }
    }
  } finally {
    model?.stop();
    await session.release();
  }
});
