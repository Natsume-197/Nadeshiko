<script setup lang="ts">
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import type { StudySettings } from '~/utils/study';
import { type MovedDates, workloadApi } from '~/utils/studyWorkload';

/** The cards they already have, moved to the days that the settings give now. A card takes them at its next review by
 * itself: here they see the days before and after, and it can be taken back. */
const props = defineProps<{ settings: StudySettings; form: string }>();
const emit = defineEmits<{ ready: [isReady: boolean]; done: [] }>();

/** How long it can be taken back. */
const UNDO_MS = 15_000;

const { t } = useI18n();
const { formatNumber } = useFormat();
const say = useActionToast();
const account = userStore();
const readerId = () => Number(account.userId);

const preview = shallowRef<MovedDates | null>(null);
const failed = ref(false);
const busy = ref(false);
const today = computed(() => studyDayOf(Date.now(), props.settings.timeZone, props.settings.dayStartHour));

async function look() {
  failed.value = false;
  try {
    preview.value = await workloadApi.previewDates(props.settings, readerId());
  } catch (error) {
    failed.value = true;
    handleApiError('study:dates-preview-failed', error, { toastKey: false });
  }
}
onMounted(look);
watch(
  () => Boolean(preview.value?.moved) && !busy.value,
  (isReady) => emit('ready', isReady),
  { immediate: true },
);

async function undo(batch: string) {
  try {
    await workloadApi.undoDates(batch, readerId());
    say(t('study.cards.undone'));
  } catch (error) {
    handleApiError('study:dates-failed', error);
  }
}
async function move() {
  if (busy.value || !preview.value?.moved) return;
  busy.value = true;
  try {
    const { moved, batch } = await workloadApi.moveDates(readerId());
    posthog.capture('study_dates_moved', { cards: moved });
    const message = t('study.dates.done', { count: formatNumber(moved) }, moved);
    if (batch) say(message, t('study.review.undo'), () => undo(batch), UNDO_MS);
    else say(message);
    emit('done');
  } catch (error) {
    handleApiError('study:dates-failed', error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form :id="form" class="dates" data-testid="study-dates" @submit.prevent="move">
    <p v-if="failed" role="alert" class="dates__failed">
      {{ t('study.review.loadFailed') }}
      <button type="button" class="nd-btn nd-study-btn" @click="look">{{ t('study.review.retry') }}</button>
    </p>
    <span v-else-if="!preview" class="nd-spinner" role="status" :aria-label="t('study.loading')" />
    <p v-else-if="preview.moved === 0">{{ t('study.dates.nothing') }}</p>
    <template v-else>
      <p>{{ t('study.dates.moved', { count: formatNumber(preview.moved) }, preview.moved) }}</p>
      <StudyMovedDays :today="today" :before="preview.before" :after="preview.after" />
    </template>
  </form>
</template>

<style scoped>
.dates {
  display: grid;
  min-height: 120px;
  align-content: start;
  gap: 16px;
  font-size: 15px;
  line-height: 1.5;
}

.dates > .nd-spinner {
  margin: 44px auto;
}

.dates__failed {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
</style>
