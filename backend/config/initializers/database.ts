import { AppDataSource, initializeDatabase, requireCurrentSchema } from '@config/database';
import { isLocalEnvironment } from '@config/environment';
import type { RuntimeInitializer } from './types';

export const databaseInitializer: RuntimeInitializer = {
  name: 'database',
  initialize: async () => {
    await initializeDatabase();
    // Locally the schema is managed by hand with the `db:` scripts.
    if (!isLocalEnvironment()) await requireCurrentSchema();
  },
  shutdown: async () => {
    if (AppDataSource.isInitialized) {
      await AppDataSource.destroy();
    }
  },
};
