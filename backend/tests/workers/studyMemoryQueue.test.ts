import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@app/models';
import { askForFit, loadMemory } from '@app/services/study/memoryFit';
import { updateStudySettings } from '@app/services/study/settings';
import { runStudyFit } from '@app/workers/studyMemoryQueue';
import { runNode } from '@lib/runNode';
import { seedCoreFixtures } from '../fixtures/core';
import { useRawQueriesAgainstTestDb } from '../helpers/rawQuery';
import { setupTestSuite, TestDataSource } from '../helpers/setup';

vi.mock('@lib/runNode', () => ({ runNode: vi.fn() }));

setupTestSuite();
useRawQueriesAgainstTestDb();

describe('a round of the study weights', () => {
  let reader: User;

  beforeEach(async () => {
    vi.mocked(runNode).mockReset().mockResolvedValue();
    reader = (await seedCoreFixtures()).users.regular;
    await updateStudySettings(TestDataSource, reader.id, {});
    await TestDataSource.query(`UPDATE "StudySettings" SET weights_checked_at = now() - interval '1 day'`);
  });

  it('takes no process when nobody needs it', async () => {
    expect(await runStudyFit()).toBe(false);
    expect(runNode).not.toHaveBeenCalled();
  });

  it('takes one for all of them', async () => {
    await askForFit(TestDataSource, reader.id);
    expect(await runStudyFit()).toBe(true);
    expect(runNode).toHaveBeenCalledOnce();
  });

  it('leaves nobody waiting when its process dies', async () => {
    await askForFit(TestDataSource, reader.id);
    vi.mocked(runNode).mockRejectedValue(new Error('ended with SIGKILL'));

    await expect(runStudyFit()).rejects.toThrow('SIGKILL');
    expect((await loadMemory(TestDataSource, reader.id)).asked).toBe(false);
  });
});
