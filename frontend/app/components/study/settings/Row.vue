<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';
import type { DeckSettings } from '~/utils/study';

/** A setting of all the decks. Those that have it their own way are named under it, and lead to their settings. */
const props = defineProps<{
  name: string;
  about?: string;
  /** What a deck calls it, when a deck can have it its own way. */
  of?: keyof DeckSettings;
}>();

const { t } = useI18n();
const ways = useOwnWays();
const decks = computed(() => (props.of && ways ? ways.decksWith(props.of) : []));
const own = computed(() => {
  const [first, ...others] = decks.value;
  if (!first) return '';
  return others.length > 0
    ? t('study.settings.useOwn', { count: decks.value.length })
    : t('study.settings.usesOwn', { name: first.name });
});
</script>

<template>
  <StudyLine :name="name" :about="about" class="setting-row">
    <template v-if="own || $slots.note" #note>
      <slot name="note" />
      <button v-if="decks.length === 1" type="button" class="setting-row__own" data-testid="study-own-way" @click="decks[0] && ways?.open(decks[0])">
        {{ own }}<UiBaseIcon :path="mdiChevronRight" w="w-[15px]" h="h-[15px]" :size="15" />
      </button>
      <div v-else-if="own">
        <StudyMoreMenu id="nd-study-own-ways" :label="own" button-class="setting-row__own" width="min-w-52" test-id="study-own-way">
          <template #button>{{ own }}<UiBaseIcon :path="mdiChevronRight" w="w-[15px]" h="h-[15px]" :size="15" /></template>
          <StudyMenuItem v-for="deck in decks" :key="deck.id" :text="deck.name" @click="ways?.open(deck)" />
        </StudyMoreMenu>
      </div>
    </template>
    <slot />
    <template v-if="$slots.under" #under><slot name="under" /></template>
  </StudyLine>
</template>

<style scoped>
.setting-row :deep(.setting-row__own) {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  font-size: 13px;
  font-weight: 400;
  line-height: 20px;
  text-align: start;
  color: var(--ink-muted);
}

.setting-row :deep(.setting-row__own:hover) {
  color: var(--ink);
}

/* Room for a finger, without pushing the lines apart. */
.setting-row :deep(.setting-row__own)::after {
  position: absolute;
  inset: -4px -10px -12px;
  content: '';
}
</style>
