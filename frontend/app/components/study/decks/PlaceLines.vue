<script setup lang="ts">
import { mdiArrowCollapseUp, mdiArrowDown, mdiArrowUp } from '@mdi/js';

/** The lines of a menu that put a deck, or a source of one, in another place. `place` is where it stands among the others. */
const props = defineProps<{ place: { at: number; of: number }; testId: string }>();
const emit = defineEmits<{ move: [to: number] }>();

const { t } = useI18n();
const last = computed(() => props.place.of - 1);
</script>

<template>
  <template v-if="last > 0">
    <hr class="nd-menu-divider" />
    <StudyMenuItem v-if="place.at > 0" :icon="mdiArrowCollapseUp" :text="t('study.source.top')" :data-testid="`${testId}-top`" @click="emit('move', 0)" />
    <StudyMenuItem v-if="place.at > 1" :icon="mdiArrowUp" :text="t('study.source.up')" :data-testid="`${testId}-up`" @click="emit('move', place.at - 1)" />
    <StudyMenuItem v-if="place.at < last" :icon="mdiArrowDown" :text="t('study.source.down')" :data-testid="`${testId}-down`" @click="emit('move', place.at + 1)" />
  </template>
</template>
