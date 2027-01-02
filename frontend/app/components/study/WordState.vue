<script setup lang="ts">
import { mdiChevronDown } from '@mdi/js';
import type { WordStateInfo } from '~/composables/useVocabulary';
import { standingOf, type WordStanding } from '~/utils/wordMenu';

/** How a word of a list stands and where it is studied. It opens the menu of the word, with whatever comes in the slot
 * after it. */
const props = defineProps<{
  word: WordStateInfo & { wordId: number; headword: string; reading: string | null };
  where: string;
}>();

const { t } = useI18n();
const { choose } = useStudyWords();
const { placeOf } = useWordPlace();

const DOTS: Record<WordStanding, string> = {
  unknown: 'var(--ink-faint)',
  mature: 'var(--study-mature)',
  mastered: 'var(--study-known)',
  covered: 'var(--study-mature)',
  young: 'var(--study-young)',
  learning: 'var(--study-learn)',
  new: 'var(--study-new)',
  suspended: 'var(--ink-faint)',
  ignored: 'var(--ink-faint)',
};
const standing = computed(() => standingOf(props.word.state));
const place = computed(() => placeOf(props.word));
</script>

<template>
  <SearchDropdownContainer
    :dropdown-id="`word-${word.wordId}`"
    teleport
    teleport-align="start"
    dropdown-container-class="z-60 min-w-52 !p-1"
  >
    <SearchDropdownMainButton
      :show-chevron="false"
      test-id="word-state-button"
      dropdown-button-class="word-state group -mx-2 inline-flex max-w-full items-center gap-x-2 rounded-md px-2 py-1 text-start text-sm text-ink transition-colors hover:bg-lift cursor-pointer"
    >
      <span class="size-2 shrink-0 rounded-full" :style="{ background: DOTS[standing] }" />
      <span class="shrink-0 whitespace-nowrap">{{ t(`vocabulary.wordState.${standing}`) }}</span>
      <small v-if="place" class="word-place min-w-0 truncate text-[13px] text-ink-faint" :title="place" data-testid="word-place">{{ place }}</small>
      <UiBaseIcon :path="mdiChevronDown" :size="14" class="word-chevron shrink-0 text-ink-faint opacity-60 group-hover:opacity-100" />
    </SearchDropdownMainButton>
    <template #content>
      <StudyWordMenu :info="word" @choose="choose($event, word, word, where)" />
      <slot />
    </template>
  </SearchDropdownContainer>
</template>

<style scoped>
/* Where the list has no room for columns, the place goes under the state. */
@container (max-width: 48rem) {
  :deep(.word-state:has(.word-place)) {
    flex-wrap: wrap;
  }
  .word-place {
    flex-basis: 100%;
    padding-inline-start: 0.875rem;
  }
  .word-chevron {
    display: none;
  }
}
</style>
