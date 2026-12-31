<script setup lang="ts">
import { mdiConnection } from '@mdi/js';
import type { ModelProblem } from '~/utils/saidWords';

/** Why our model reads nothing. */
const props = defineProps<{ problem: ModelProblem; isRunning: boolean }>();

const { t } = useI18n();
const text = computed(() => {
  if (props.problem === 'offline') return t(props.isRunning ? 'adminWords.problem.retrying' : 'adminWords.problem.offline');
  return t(`adminWords.problem.${props.problem}`);
});
</script>

<template>
  <p class="flex items-start gap-2.5 rounded-lg bg-amber-500/10 px-3.5 py-2.5 text-sm text-ink" role="status" data-testid="models-problem">
    <UiBaseIcon :path="mdiConnection" :size="18" w="w-[18px]" h="h-[18px]" class="mt-px shrink-0 text-amber-400" />
    {{ text }}
  </p>
</template>
