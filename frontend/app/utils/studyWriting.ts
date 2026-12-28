import { writingCue } from '@brigadasos/nadeshiko-shared/study';
import type { KanjiExercise } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudyScene } from '~/utils/study';

/** The whole spoken form is the cue, even for irregular readings like 大人. An
 * inflected example asks for exactly what was said, keeping the lemma on the back. */
export function writingPrompt(exercise: KanjiExercise, scene?: StudyScene | null) {
  if (!exercise.parts || !scene) return null;
  const { content, tokens } = scene.segment.textJa;
  const word = exercise.character;
  const reading = exercise.readings[0];
  if (!reading || !tokens) return null;
  return writingCue(word, reading, content, tokens, scene.wordTokens);
}
