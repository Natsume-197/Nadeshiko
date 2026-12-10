import '@config/boot';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { AppDataSource } from '@config/database';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { segmentParser } from '@app/services/parser';
import { DERIVED_DATA, databaseStamps } from '@app/services/derivedData/registry';
import { type Action, syncDerivedData } from '@app/services/derivedData/sync';
import { portableCommand } from './lib/portableSpawn';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * Rebuild the derived datasets that are out of date (`app/services/derivedData/registry.ts`). The release workflows run
 * it after every deploy, in a one-off container; local setup runs it last. With everything current it changes nothing.
 *
 *   npm run data:sync [-- --dry-run]
 *
 * `--dry-run` prints what would be rebuilt and why, and writes nothing. One sync at a time per database: a second one
 * waits for the first, then finds what the first already rebuilt.
 */
const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });
const dryRun = values['dry-run'] ?? false;

/** Same key for every environment; each environment has its own database. */
const LOCK_KEY = "hashtext('nadeshiko:data-sync')";

function runCommand([command, ...args]: string[]): Promise<void> {
  if (!command) return Promise.resolve();
  const portable = portableCommand(command, args);
  return new Promise((resolve, reject) => {
    const child = spawn(portable.command, portable.args, { stdio: 'inherit', shell: portable.shell, env: process.env });
    child.on('error', reject);
    child.on('exit', (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`'${[command, ...args].join(' ')}' failed (${signal ?? code})`)),
    );
  });
}

function describe(action: Action): string {
  if (action.action === 'current') return `${action.name}: current`;
  if (action.action === 'adopt') return `${action.name}: existing data adopted as version ${action.version}`;
  const commands = action.commands.map((c) => c.join(' ')).join(' && ');
  return `${action.name}: ${dryRun ? 'would rebuild' : 'rebuilding'} (${action.reasons.join('; ')}): ${commands}`;
}

async function main(): Promise<void> {
  await AppDataSource.initialize();
  const lock = AppDataSource.createQueryRunner();
  await lock.connect();
  try {
    if (!dryRun) await lock.query(`SELECT pg_advisory_lock(${LOCK_KEY})`);
    const actions = await syncDerivedData({
      ctx: { ds: AppDataSource, es: client, index: INDEX_NAME, parserVersion: segmentParser.version },
      registry: DERIVED_DATA,
      stamps: databaseStamps(AppDataSource),
      run: runCommand,
      dryRun,
      log: (action) => logger.info({ dataset: action.name, action: action.action, dryRun }, describe(action)),
    });
    const built = actions.filter((a) => a.action === 'build').length;
    logger.info(
      { built, dryRun },
      built ? `data:sync ${dryRun ? 'would rebuild' : 'rebuilt'} ${built}` : 'data:sync: all current',
    );
  } finally {
    if (!dryRun) await lock.query(`SELECT pg_advisory_unlock(${LOCK_KEY})`).catch(() => undefined);
    await lock.release();
  }
}

runWithDatabase('data-sync', main);
