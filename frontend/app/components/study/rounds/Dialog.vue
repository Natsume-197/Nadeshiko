<script setup lang="ts">
import type { StudySettings } from '~/utils/study';
import type { RoundsAsked, StudyRoundsState } from '~/utils/studyRounds';

/** Today's cards in rounds, from the start page. */
defineProps<{ open: boolean; state: StudyRoundsState | null; settings: StudySettings; busy: boolean }>();
const emit = defineEmits<{ close: []; start: [asked: RoundsAsked] }>();

const { t } = useI18n();
const form = useId();
</script>

<template>
  <StudyWindow :open="open" :title="t('study.rounds.title')" size="list" data-testid="study-rounds-dialog" @close="emit('close')">
    <StudyRoundsSetup :form="form" :state="state" :settings="settings" @start="emit('start', $event)" />
    <template #foot>
      <button type="submit" :form="form" class="nd-btn-accent" :disabled="busy || !state?.left" data-testid="study-rounds-start">{{ t('study.rounds.start') }}</button>
    </template>
  </StudyWindow>
</template>
