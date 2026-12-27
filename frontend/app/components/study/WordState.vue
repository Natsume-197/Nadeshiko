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
  unknown: 'bg-ink-faint',
  known: 'bg-emerald-400',
  covered: 'bg-emerald-400',
  studying: 'bg-sky-400',
  ignored: 'bg-ink-faint',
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
      dropdown-button-class="group -mx-2 inline-flex flex-wrap items-center gap-x-2 rounded-md px-2 py-1 text-start text-sm text-ink transition-colors hover:bg-lift cursor-pointer"
    >
      <span class="size-1.5 shrink-0 rounded-full" :class="DOTS[standing]" />
      <span>{{ t(`vocabulary.wordState.${standing}`) }}</span>
      <small v-if="place" class="word-place text-xs text-ink-faint" data-testid="word-place">{{ place }}</small>
      <UiBaseIcon :path="mdiChevronDown" :size="14" class="word-chevron text-ink-faint opacity-60 group-hover:opacity-100" />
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
  .word-place {
    flex-basis: 100%;
    padding-inline-start: 0.875rem;
  }
  .word-chevron {
    display: none;
  }
}
</style>
