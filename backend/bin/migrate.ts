import { z } from 'zod/v4';
import { applyMigrations } from './lib/migrations';

/**
 * Applies the pending migrations before a deploy switches versions (`.kamal/hooks/pre-deploy`), in a one-off
 * container of the new image. Exits with 1 if one fails, and then Kamal does not start the new version.
 *
 *   npm run db:migrate:deploy
 *
 * It reads only the address and the login of Postgres, not `@config/config`. Kamal gives a one-off container the secrets
 * of the last deploy, so a release that brings a new required secret would stop here otherwise.
 */
const env = z
  .object({
    POSTGRES_HOST: z.string().min(1),
    POSTGRES_PORT: z.coerce.number().int().positive(),
    POSTGRES_USER: z.string().min(1),
    POSTGRES_PASSWORD: z.string().min(1),
    POSTGRES_DB: z.string().min(1),
  })
  .parse(process.env);

const started = Date.now();
try {
  const applied = await applyMigrations({
    host: env.POSTGRES_HOST,
    port: env.POSTGRES_PORT,
    username: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
    database: env.POSTGRES_DB,
  });
  console.log(`Migrations applied: ${applied.length}, in ${((Date.now() - started) / 1000).toFixed(1)} s`);
} catch (error) {
  console.error('Migrations failed. The ones before it stay applied; the next deploy begins at this one.', error);
  process.exitCode = 1;
}
