import { useDocumentVisibility, useIntervalFn } from '@vueuse/core';
import { handleApiError } from '~/utils/apiError';
import { type StudyMemory, studyApi } from '~/utils/study';
import { useToastError } from '~/utils/toast';

const LOOK_EVERY_MS = 2_000;

/** Dates that fit their own memory, worked out when the reader asks for it. */
export function useStudyMemory({
  settings,
  failed,
  load,
}: Pick<ReturnType<typeof useStudy>, 'settings' | 'failed' | 'load'>) {
  const { t } = useI18n();
  const account = userStore();
  /** The ones of theirs that there are to work it out from. Null until it is known. */
  const answers = ref<number | null>(null);
  const working = ref(false);
  /** The last look there was when they asked for this one. */
  let before: number | null | undefined;
  /** One question at a time: what an older one says never comes after a newer one. */
  let isAsking = false;

  function begin(): void {
    before = settings.value?.weightsLookedAt;
    working.value = true;
  }

  async function hear(found: StudyMemory): Promise<void> {
    if (found.asked && !working.value) begin();
    if (!found.asked && working.value) {
      // It is over, and the settings say what came out of it. Without them it asks again.
      await load();
      if (failed.value) return;
      if (settings.value?.weightsLookedAt === before) useToastError(t('study.memory.failed'));
      working.value = false;
    }
    answers.value = found.answers;
  }

  async function look(): Promise<void> {
    if (isAsking) return;
    isAsking = true;
    try {
      await hear(await studyApi.memory());
    } catch (error) {
      handleApiError('study:memory-failed', error, { toastKey: false });
    } finally {
      isAsking = false;
    }
  }
  onMounted(look);
  const visibility = useDocumentVisibility();
  useIntervalFn(() => {
    if (working.value && visibility.value === 'visible') void look();
  }, LOOK_EVERY_MS);

  async function workOut(): Promise<void> {
    isAsking = true;
    begin();
    try {
      await hear(await studyApi.fit(Number(account.userId)));
    } catch (error) {
      working.value = false;
      handleApiError('study:fit-failed', error, { toastKey: 'study.memory.failed' });
    } finally {
      isAsking = false;
    }
  }

  return { answers, working, workOut };
}
