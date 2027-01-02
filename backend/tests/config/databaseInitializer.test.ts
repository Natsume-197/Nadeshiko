import { beforeEach, describe, expect, it, vi } from 'vitest';

const { initializeDatabase, requireCurrentSchema, isLocalEnvironment } = vi.hoisted(() => ({
  initializeDatabase: vi.fn(),
  requireCurrentSchema: vi.fn(),
  isLocalEnvironment: vi.fn(),
}));
vi.mock('@config/database', () => ({
  AppDataSource: { isInitialized: false },
  initializeDatabase,
  requireCurrentSchema,
}));
vi.mock('@config/environment', () => ({ isLocalEnvironment }));

import { databaseInitializer } from '@config/initializers/database';

const start = async () => databaseInitializer.initialize({} as any);

beforeEach(() => {
  vi.resetAllMocks();
});

describe('databaseInitializer', () => {
  it('does not start a deployed server whose database has pending migrations', async () => {
    isLocalEnvironment.mockReturnValue(false);
    requireCurrentSchema.mockRejectedValue(new Error('pending'));
    await expect(start()).rejects.toThrow('pending');
  });

  it('leaves the schema of a local database to the db: scripts', async () => {
    isLocalEnvironment.mockReturnValue(true);
    await start();
    expect(initializeDatabase).toHaveBeenCalledOnce();
    expect(requireCurrentSchema).not.toHaveBeenCalled();
  });
});
