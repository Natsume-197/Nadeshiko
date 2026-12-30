/** Setup of the `services` project: the copies of this process, from `copyServices.ts`. */
import './testEnv';
import { inject } from 'vitest';

const { database, index } = inject('copies');
process.env.POSTGRES_DB = `${database}_${process.env.VITEST_POOL_ID}`;
process.env.ELASTICSEARCH_INDEX = `${index}_${process.env.VITEST_POOL_ID}`;
