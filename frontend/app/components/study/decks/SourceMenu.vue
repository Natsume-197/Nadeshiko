<script setup lang="ts">
import {
  mdiArrowCollapseUp,
  mdiArrowDown,
  mdiArrowUp,
  mdiClose,
  mdiCogOutline,
  mdiEyeOutline,
  mdiPauseCircleOutline,
  mdiPlayCircleOutline,
} from '@mdi/js';
import type { StudySource } from '~/utils/study';
import { wordsPath } from '~/utils/studyDecks';

/** What can be done with a source of a deck. `place` is where it stands among the ones that come in order. */
const props = defineProps<{
  source: StudySource;
  name: string;
  place: { at: number; of: number } | null;
  busy: boolean;
}>();
const emit = defineEmits<{ settings: []; active: [active: boolean]; move: [to: number]; remove: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const at = computed(() => props.place?.at ?? 0);
const last = computed(() => (props.place?.of ?? 1) - 1);
</script>

<template>
  <StudyMoreMenu :id="`nd-study-source-${source.id}`" :label="t('study.decks.options', { name })" :test-id="`study-source-menu-${source.id}`" :disabled="busy">
    <StudyMenuItem :icon="mdiCogOutline" :text="t('study.source.settings')" data-testid="study-source-settings" @click="emit('settings')" />
    <StudyMenuItem :icon="mdiEyeOutline" :text="t('study.source.see')" :end="formatNumber(source.words.total)" :to="localePath(wordsPath(source))" data-testid="study-source-words" />
    <StudyMenuItem v-if="source.active" :icon="mdiPauseCircleOutline" :text="t('study.source.pause')" data-testid="study-source-pause" @click="emit('active', false)" />
    <StudyMenuItem v-else :icon="mdiPlayCircleOutline" :text="t('study.source.resume')" data-testid="study-source-resume" @click="emit('active', true)" />
    <template v-if="last > 0">
      <hr class="nd-menu-divider" />
      <StudyMenuItem v-if="at > 0" :icon="mdiArrowCollapseUp" :text="t('study.source.top')" data-testid="study-source-top" @click="emit('move', 0)" />
      <StudyMenuItem v-if="at > 1" :icon="mdiArrowUp" :text="t('study.source.up')" data-testid="study-source-up" @click="emit('move', at - 1)" />
      <StudyMenuItem v-if="at < last" :icon="mdiArrowDown" :text="t('study.source.down')" data-testid="study-source-down" @click="emit('move', at + 1)" />
    </template>
    <hr class="nd-menu-divider" />
    <StudyMenuItem :icon="mdiClose" :text="t('study.source.remove')" danger data-testid="study-source-remove" @click="emit('remove')" />
  </StudyMoreMenu>
</template>
