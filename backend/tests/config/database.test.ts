import { afterEach, describe, expect, it, vi } from 'vitest';
import { MigrationExecutor } from 'typeorm';
import { AppDataSource, initializeDatabase, requireCurrentSchema } from '@config/database';
import { logger } from '@config/log';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AppDataSource options', () => {
  it('keeps maxQueryExecutionTime truthy so TypeORM calls the instrumented slow-query hook', () => {
    const { maxQueryExecutionTime } = AppDataSource.options;
    expect(maxQueryExecutionTime).toBeGreaterThan(0);
  });
});

describe('initializeDatabase', () => {
  it('logs success when database initialization succeeds', async () => {
    vi.spyOn(AppDataSource, 'initialize').mockResolvedValueOnce(AppDataSource as any);
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => logger);

    await initializeDatabase();

    expect(infoSpy).toHaveBeenCalledWith('Database connection established successfully');
  });

  it('logs and rethrows when initialization fails', async () => {
    const error = new Error('db init failed');
    vi.spyOn(AppDataSource, 'initialize').mockRejectedValueOnce(error);
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => logger);

    await expect(initializeDatabase()).rejects.toThrow('db init failed');
    expect(errorSpy).toHaveBeenCalledWith(error, 'Database connection failed');
  });
});

describe('requireCurrentSchema', () => {
  const pending = (...names: string[]) =>
    vi
      .spyOn(MigrationExecutor.prototype, 'getPendingMigrations')
      .mockResolvedValueOnce(names.map((name) => ({ name })) as any);

  it('lets a server start when every migration is applied', async () => {
    pending();
    await expect(requireCurrentSchema()).resolves.toBeUndefined();
  });

  it('stops one that is ahead of its database, and says from which migration', async () => {
    pending('AddColumn1700000000001', 'AddIndex1700000000002');
    await expect(requireCurrentSchema()).rejects.toThrow('2 pending migration(s), from AddColumn1700000000001');
  });
});
