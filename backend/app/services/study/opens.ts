import type { DataSource } from 'typeorm';
import type { UnderstoodShow } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudyShow } from './sources';
import { shareAfter } from './opening';
import { understoodWords, unlockOrder } from './unlock';

/** How many new words ahead a show is looked at. */
const AHEAD = 50;

/** How much a reader understands of a show or a text, now and after the words that open the most of it; null when its
 * sentences cannot be read now. */
export async function understoodShow(
  db: DataSource,
  userId: number,
  vocabulary: Parameters<typeof understoodWords>[2],
  show: StudyShow,
): Promise<UnderstoodShow | null> {
  const order = await unlockOrder(db, userId, await understoodWords(db, userId, vocabulary), show);
  if (!order || order.total === 0) return null;
  const words = Math.min(AHEAD, order.words.length);
  const [now, share] = [shareAfter(order), shareAfter(order, words)];
  return { now, soon: share > now ? { words, share } : null };
}
