import { useLocalStorage } from '@vueuse/core';
import { SCENES_PER_WORD, type ScenesPerWord } from '~/utils/studyListen';

/** How many scenes of each word the reader listens to, as this device remembers it. */
export function useScenesPerWord() {
  const kept = useLocalStorage<number>('study-listen-scenes', 1, { writeDefaults: false });
  return computed<ScenesPerWord>({
    get: () => SCENES_PER_WORD.find((scenes) => scenes === kept.value) ?? 1,
    set: (scenes) => {
      kept.value = scenes;
    },
  });
}
