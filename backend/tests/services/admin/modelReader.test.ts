import { beforeEach, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';

const steps = vi.hoisted(() => ({
  claimBatch: vi.fn(),
  failBatch: vi.fn(),
  publishTitle: vi.fn(),
  putOff: vi.fn(),
  queueNewTitles: vi.fn(),
  resumeReading: vi.fn(),
  saveBatch: vi.fn(),
  titleToPublish: vi.fn(),
}));
const { askModel, isModelConnected, sleep, stopTitles } = vi.hoisted(() => ({
  stopTitles: vi.fn(),
  askModel: vi.fn(),
  isModelConnected: vi.fn(),
  sleep: vi.fn(),
}));
vi.mock('@app/services/admin/modelReading', () => steps);
vi.mock('@app/services/admin/modelTitles', () => ({ MODEL_LOCK: 1, MODEL_VERSION: 'v1', stopTitles }));
vi.mock('node:timers/promises', () => ({ setTimeout: sleep }));
vi.mock('@app/services/admin/modelAnswers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/admin/modelAnswers')>()),
  askModel,
  isModelConnected,
}));

import { ModelProblemError } from '@app/services/admin/modelAnswers';
import { readTitles } from '@app/services/admin/modelReader';

const BATCH = { ticket: 'a', items: [], dictionary: [] };
const query = vi.fn();
const release = vi.fn(async () => undefined);
const db = { createQueryRunner: () => ({ query, release }) } as unknown as DataSource;

/** Runs until there is nothing more to ask, with every wait gone. */
async function readAll(isBusy?: () => boolean) {
  const stop = new AbortController();
  const waits: number[] = [];
  sleep.mockImplementation(async (ms: number) => {
    waits.push(ms);
    if (waits.length > 10) stop.abort();
  });
  await readTitles(db, { signal: stop.signal, onRest: () => stop.abort(), isBusy });
  return waits;
}

beforeEach(() => {
  for (const step of [...Object.values(steps), askModel, isModelConnected, sleep, stopTitles, query]) step.mockReset();
  isModelConnected.mockReturnValue(true);
  query.mockResolvedValue([{ acquired: true }]);
  steps.titleToPublish.mockResolvedValue(null);
  steps.claimBatch.mockResolvedValue(null);
});

it('reads what is queued and puts it in place', async () => {
  steps.claimBatch.mockResolvedValueOnce(BATCH);
  steps.titleToPublish.mockResolvedValueOnce(null).mockResolvedValueOnce(49);
  askModel.mockResolvedValueOnce([]);
  await readAll();
  expect(steps.saveBatch).toHaveBeenCalledExactlyOnceWith(db, 'a', []);
  expect(steps.publishTitle).toHaveBeenCalledExactlyOnceWith(db, 49);
  expect(release).toHaveBeenCalled();
});

it('does nothing where the model is not connected, while another one reads, or while something heavy runs', async () => {
  isModelConnected.mockReturnValueOnce(false);
  await readAll();
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValue([{ acquired: false }]);
  await readAll();
  query.mockResolvedValue([{ acquired: true }]);
  await readAll(() => true);
  expect(steps.claimBatch).not.toHaveBeenCalled();
});

it('tries again when the model does not answer, longer each time, and then stops the queue', async () => {
  for (let time = 0; time < 5; time++) steps.claimBatch.mockResolvedValueOnce(BATCH);
  askModel.mockRejectedValue(new ModelProblemError('offline', 'status 500'));
  expect(await readAll()).toEqual([5_000, 20_000, 60_000, 180_000, 2_000, 15_000]);
  expect(steps.putOff).toHaveBeenCalledTimes(4);
  expect(stopTitles).toHaveBeenCalledExactlyOnceWith(db, 'offline');
});

it('stops at once when its key is not good, and goes on with the next title when one cannot be understood', async () => {
  steps.claimBatch.mockResolvedValueOnce(BATCH);
  askModel.mockRejectedValueOnce(new ModelProblemError('key', '401'));
  await readAll();
  expect(stopTitles).toHaveBeenCalledExactlyOnceWith(db, 'key');

  steps.claimBatch.mockResolvedValueOnce(BATCH).mockResolvedValueOnce({ ...BATCH, ticket: 'b' });
  steps.saveBatch.mockRejectedValueOnce(new Error('The model chose what is not there'));
  askModel.mockResolvedValue([]);
  await readAll();
  expect(steps.failBatch).toHaveBeenCalledExactlyOnceWith(db, 'a');
  expect(steps.saveBatch).toHaveBeenLastCalledWith(db, 'b', []);
});
