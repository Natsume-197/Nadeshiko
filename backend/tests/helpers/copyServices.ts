/** Global setup of the `services` project: each of its processes works on its own copy of the test database and on its
 * own search index, so its files run several at a time. The names have the pid of the run: two runs do not meet. */
import './testEnv';
import { Client } from 'pg';
import type { TestProject } from 'vitest/node';
import { client as elasticsearch } from '@config/elasticsearch';
import { getAdminPostgresConfig, getAppPostgresConfig } from '@config/postgresConfig';
import { config } from '@config/config';
import elasticsearchSchema from 'config/elasticsearch-schema.json';

const template = getAppPostgresConfig();
const databases = `${template.database}_run`;
// The role of the test user reaches `<index>_v*`, which is why these start like that.
const indices = `${config.ELASTICSEARCH_INDEX}_vrun`;

function reasonOf(error: unknown): string {
  // Nothing that listens on `localhost` is an AggregateError without a message.
  return error instanceof AggregateError ? error.errors.map(String).join(' | ') : String(error);
}

async function connectAsAdmin(): Promise<Client> {
  const { database, ...admin } = getAdminPostgresConfig();
  const postgres = new Client({ ...admin, database, connectionTimeoutMillis: 1500 });
  try {
    await postgres.connect();
    return postgres;
  } catch (error) {
    throw new Error(
      `Could not connect to PostgreSQL as '${admin.user}' at ${admin.host}:${admin.port}: ${reasonOf(error)}\n` +
        '  Start it first:                   cd backend && docker compose up -d postgres\n' +
        '  Then create the test database:    npm run test:setup\n' +
        '  With another port or superuser:   put them in backend/.env.test.local\n' +
        '  The tests that need no database:  npx vitest run --project unit',
      { cause: error },
    );
  }
}

/** Whether the run that a copy belongs to is still going. */
function isRunning(name: string, prefix: string): boolean {
  try {
    process.kill(Number.parseInt(name.slice(prefix.length), 10), 0);
    return true;
  } catch (error) {
    // Any other error does not say that it has ended.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

async function copyDatabase(postgres: Client, copies: number, name: (n: number) => string): Promise<void> {
  const { rows } = await postgres.query<{ datname: string }>(
    'SELECT datname FROM pg_database WHERE starts_with(datname, $1)',
    [databases],
  );
  // A run that was killed leaves its copies.
  for (const { datname } of rows)
    if (!isRunning(datname, databases)) await postgres.query(`DROP DATABASE IF EXISTS "${datname}"`);
  for (let n = 1; n <= copies; n++)
    await postgres.query(`CREATE DATABASE "${name(n)}" TEMPLATE "${template.database}" OWNER "${template.user}"`);
}

async function deleteIndices(which: (name: string) => boolean): Promise<void> {
  const names = Object.keys(await elasticsearch.indices.get({ index: `${indices}*` })).filter(which);
  if (names.length > 0) await elasticsearch.indices.delete({ index: names });
}

async function createIndices(copies: number, name: (n: number) => string): Promise<void> {
  await deleteIndices((index) => !isRunning(index, indices));
  const { settings, mappings } = elasticsearchSchema as object as Record<'settings' | 'mappings', object>;
  for (let n = 1; n <= copies; n++)
    await elasticsearch.indices.create({
      index: `${name(n)}_v1`,
      aliases: { [name(n)]: { is_write_index: true } },
      settings,
      mappings,
    });
}

export default async function copyServices(project: TestProject): Promise<() => Promise<void>> {
  const copies = project.config.maxWorkers;
  const database = `${databases}${process.pid}`;
  const index = `${indices}${process.pid}`;
  const postgres = await connectAsAdmin();

  const cleanUp = async () => {
    for (let n = 1; n <= copies; n++) await postgres.query(`DROP DATABASE IF EXISTS "${database}_${n}" WITH (FORCE)`);
    await postgres.end();
    // Without Elasticsearch its tests skip themselves, and there is nothing to delete.
    await deleteIndices((name) => name.startsWith(`${index}_`)).catch(() => undefined);
    await elasticsearch.close();
  };
  try {
    await copyDatabase(postgres, copies, (n) => `${database}_${n}`);
    await createIndices(copies, (n) => `${index}_${n}`).catch((error: unknown) => {
      console.warn(`[copyServices] No search index for the tests: ${reasonOf(error)}`);
    });
  } catch (error) {
    await cleanUp();
    throw error;
  }
  project.provide('copies', { database, index });
  return cleanUp;
}
