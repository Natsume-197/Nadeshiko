<script setup lang="ts">
import type { StudySettings } from '~/utils/study';
import type { RoundsAsked } from '~/utils/studyRounds';

/** Today's cards in rounds, from the settings. Once they begin, the start page is where they go on. */
defineProps<{ settings: StudySettings; form: string }>();
const emit = defineEmits<{ ready: [isReady: boolean] }>();

const router = useRouter();
const localePath = useLocalePath();
const { state, busy, load, start } = useStudyRounds();
onMounted(() => void load());
watch(
  () => Boolean(state.value?.left) && !busy.value,
  (isReady) => emit('ready', isReady),
  { immediate: true },
);

async function begin(asked: RoundsAsked) {
  if (!busy.value && (await start(asked))) await router.push(localePath('/study'));
}
</script>

<template>
  <StudyRoundsSetup :form="form" :state="state" :settings="settings" @start="begin" />
</template>
