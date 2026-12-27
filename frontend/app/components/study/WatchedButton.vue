<script setup lang="ts">
import { mdiCheck, mdiEyeCheckOutline } from '@mdi/js';

/** Says that an episode is watched, and with that which words of theirs they have heard in it. */
const props = defineProps<{ media: string; episode: number }>();

const { t } = useI18n();
const { watchEpisode } = useStudyWords();
const isDone = ref(false);
const busy = ref(false);
watch(
  () => [props.media, props.episode],
  () => {
    isDone.value = false;
  },
);

async function watched() {
  busy.value = true;
  isDone.value = await watchEpisode(props);
  busy.value = false;
}
</script>

<template>
  <button type="button" class="nd-btn text-ink" :disabled="busy || isDone" data-testid="study-watched" @click="watched">
    <UiBaseIcon :path="isDone ? mdiCheck : mdiEyeCheckOutline" size="18" />{{ t(isDone ? 'study.watched.done' : 'study.watched.action') }}
  </button>
</template>
