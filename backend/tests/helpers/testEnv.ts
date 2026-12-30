import { config as loadDotenv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const load = (file: string, override: boolean) =>
  loadDotenv({ path: path.join(backendRoot, file), quiet: true, override }).parsed ?? {};

// Load `.env.test` with overrides so a bare run cannot inherit a development database. `.env.test.local`, which is not
// committed, changes it for one machine: another port, for example.
load('.env.test', true);
const ofThisMachine = load('.env.test.local', true);
// `.env` only fills keys absent from those, and names the superuser of the local Postgres: docker compose reads it there.
const development = load('.env', false);
for (const key of ['POSTGRES_ADMIN_USER', 'POSTGRES_ADMIN_PASSWORD'])
  if (development[key] && !ofThisMachine[key]) process.env[key] = development[key];
