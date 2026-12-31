import type { Request, Response } from 'express';
import { ANSWERS_TO_FIT } from '@brigadasos/nadeshiko-shared/studyApi';
import { AppDataSource } from '@config/database';
import { assertReader } from '@app/controllers/studyRequest';
import { assertUser } from '@app/middleware/authentication';
import { loadMemory } from '@app/services/study/memoryFit';
import { requestStudyFit } from '@app/workers/studyMemoryQueue';

/** Dates that fit the reader's own memory, worked out when they ask for it. */

export async function getStudyMemory(req: Request, res: Response): Promise<void> {
  res.json(await loadMemory(AppDataSource, assertUser(req).id));
}

export async function fitStudyMemory(req: Request, res: Response): Promise<void> {
  const { id } = assertReader(req);
  const memory = await loadMemory(AppDataSource, id);
  if (memory.asked || memory.answers < ANSWERS_TO_FIT) {
    res.json(memory);
    return;
  }
  await requestStudyFit(id);
  res.json({ ...memory, asked: true });
}
