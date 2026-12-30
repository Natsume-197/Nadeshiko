import { useStudy } from '~/composables/useStudy';
import { useStudyChoices } from '~/composables/useStudyChoices';
import type { StudyOptions } from '~/utils/study';

/** Which scene a card shows, as its menu has it for this reader. Looking for one at their level is part of Plus: without
 * it, that choice waits as it was, and the menu says what the cards do meanwhile. */
export function useSceneChoices() {
  const { scenes } = useStudyChoices();
  const { summary } = useStudy();
  /** Until it is known, nothing is marked. */
  const hasPlus = computed(() => summary.value?.plus ?? true);
  return {
    choices: computed(() => scenes.value.map((one) => ({ ...one, plus: one.value === 'best' && !hasPlus.value }))),
    done: (chosen: StudyOptions['scenes']) => (chosen === 'best' && !hasPlus.value ? 'new' : chosen),
  };
}
