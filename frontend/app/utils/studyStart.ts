import { START_LEVELS, type StartAnswer } from '@brigadasos/nadeshiko-shared/startLevels';
import { sendChange } from '~/utils/studyChanges';

export { START_LEVELS, type StartAnswer };

/** Marks as known what somebody of that level knows, in place of what they said before. They can change it later in the
 * vocabulary tool. */
export async function markLevel(level: StartAnswer): Promise<void> {
  await sendChange('/v1/user/vocabulary/level', { method: 'PUT', body: { level } });
}
