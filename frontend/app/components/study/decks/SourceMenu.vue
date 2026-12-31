<script setup lang="ts">
import {
  mdiClose,
  mdiCogOutline,
  mdiEyeOutline,
  mdiPauseCircleOutline,
  mdiPlayCircleOutline,
} from '@mdi/js';
import type { SourceOptions, StudySource } from '~/utils/study';
import { episodesOf, wordsPath } from '~/utils/studyDecks';

/** What can be done with a source of a deck. `place` is where it stands among the ones that come in order. */
const props = defineProps<{
  source: StudySource;
  name: string;
  place: { at: number; of: number } | null;
  busy: boolean;
  /** They have Plus. */
  plus: boolean;
}>();
const emit = defineEmits<{ settings: []; active: [active: boolean]; move: [to: number]; remove: []; episode: [change: Pick<SourceOptions, 'episode' | 'listAt'>] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const episodes = computed(() => episodesOf(props.source, props.plus));
</script>

<template>
  <StudyMoreMenu :id="`nd-study-source-${source.id}`" :label="t('study.decks.options', { name })" :test-id="`study-source-menu-${source.id}`" :disabled="busy">
    <template v-if="episodes">
      <StudySourceEpisode :media="source.media" :episodes="episodes" :options="source.options" class="source-menu__episode" @choose="emit('episode', $event)" />
      <hr class="nd-menu-divider" />
    </template>
    <StudyMenuItem :icon="mdiCogOutline" :text="t('study.source.settings')" data-testid="study-source-settings" @click="emit('settings')" />
    <StudyMenuItem :icon="mdiEyeOutline" :text="t('study.source.see')" :end="episodes ? undefined : formatNumber(source.words.total)" :to="localePath(wordsPath(source))" data-testid="study-source-words" />
    <StudyMenuItem v-if="source.active" :icon="mdiPauseCircleOutline" :text="t('study.source.pause')" data-testid="study-source-pause" @click="emit('active', false)" />
    <StudyMenuItem v-else :icon="mdiPlayCircleOutline" :text="t('study.source.resume')" data-testid="study-source-resume" @click="emit('active', true)" />
    <StudyDecksPlaceLines v-if="place" :place="place" test-id="study-source" @move="emit('move', $event)" />
    <hr class="nd-menu-divider" />
    <StudyMenuItem :icon="mdiClose" :text="t('study.source.remove')" danger data-testid="study-source-remove" @click="emit('remove')" />
  </StudyMoreMenu>
</template>

<style scoped>
/* As wide with any of its notes: the buttons stay under the pointer that presses them. */
.source-menu__episode {
  width: 22rem;
  max-width: 100%;
  align-items: flex-start;
  padding: 6px 12px;
  font-size: 14px;
}

.nd-menu-sheet .source-menu__episode {
  width: auto;
  align-items: center;
  padding-inline: 20px;
  font-size: 16px;
}
</style>
