<script setup lang="ts">
import {
  mdiClose,
  mdiCogOutline,
  mdiEyeOutline,
  mdiPauseCircleOutline,
  mdiPlayCircleOutline,
} from '@mdi/js';
import type { StudySource } from '~/utils/study';
import { wordsPath } from '~/utils/studyDecks';

/** What can be done with a source of a deck. `place` is where it stands among the ones that come in order. */
defineProps<{
  source: StudySource;
  name: string;
  place: { at: number; of: number } | null;
  busy: boolean;
}>();
const emit = defineEmits<{ settings: []; active: [active: boolean]; move: [to: number]; remove: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
</script>

<template>
  <StudyMoreMenu :id="`nd-study-source-${source.id}`" :label="t('study.decks.options', { name })" :test-id="`study-source-menu-${source.id}`" :disabled="busy">
    <StudyMenuItem :icon="mdiCogOutline" :text="t('study.source.settings')" data-testid="study-source-settings" @click="emit('settings')" />
    <StudyMenuItem :icon="mdiEyeOutline" :text="t('study.source.see')" :end="formatNumber(source.words.total)" :to="localePath(wordsPath(source))" data-testid="study-source-words" />
    <StudyMenuItem v-if="source.active" :icon="mdiPauseCircleOutline" :text="t('study.source.pause')" data-testid="study-source-pause" @click="emit('active', false)" />
    <StudyMenuItem v-else :icon="mdiPlayCircleOutline" :text="t('study.source.resume')" data-testid="study-source-resume" @click="emit('active', true)" />
    <StudyDecksPlaceLines v-if="place" :place="place" test-id="study-source" @move="emit('move', $event)" />
    <hr class="nd-menu-divider" />
    <StudyMenuItem :icon="mdiClose" :text="t('study.source.remove')" danger data-testid="study-source-remove" @click="emit('remove')" />
  </StudyMoreMenu>
</template>
