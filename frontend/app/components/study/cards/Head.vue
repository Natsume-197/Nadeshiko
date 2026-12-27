<script setup lang="ts">
import { mdiArrowDown, mdiArrowUp } from '@mdi/js';
import type { CardListing, CardSort } from '~/utils/studyCards';

/** The names of the columns, two of which can order the list, and the box that picks the whole page. */
const props = defineProps<{ listing: CardListing; canPick: boolean }>();
const emit = defineEmits<{ sort: [change: Pick<CardListing, 'sort' | 'back'>]; pick: [] }>();

const { t } = useI18n();

/** The words to come are in the order they come. */
const canSort = computed(() => props.listing.filter !== 'next');
const isBy = (sort: CardSort) => canSort.value && props.listing.sort === sort;
const press = (sort: CardSort) => emit('sort', { sort, back: isBy(sort) && !props.listing.back });
</script>

<template>
  <div class="cards-head">
    <StudyCardsTick v-if="canPick" :checked="false" :label="t('study.cards.selectPage')" test-id="study-select-page" @pick="emit('pick')" />
    <span v-else class="cards-head__gap" />
    <div class="cards-head__columns">
      <component :is="canSort ? 'button' : 'span'" :type="canSort ? 'button' : undefined" :aria-pressed="canSort ? isBy('reading') : undefined" data-testid="study-by-reading" @click="canSort && press('reading')">
        {{ t('study.cards.column.word') }}
        <UiBaseIcon v-if="isBy('reading')" :path="listing.back ? mdiArrowDown : mdiArrowUp" w="w-3.5" h="h-3.5" :size="14" />
      </component>
      <span class="cards-head__meaning">{{ t('study.cards.column.meaning') }}</span>
      <component :is="canSort ? 'button' : 'span'" class="cards-head__due" :type="canSort ? 'button' : undefined" :aria-pressed="canSort ? isBy('due') : undefined" data-testid="study-by-due" @click="canSort && press('due')">
        {{ t('study.cards.fact.due') }}
        <UiBaseIcon v-if="isBy('due')" :path="listing.back ? mdiArrowDown : mdiArrowUp" w="w-3.5" h="h-3.5" :size="14" />
      </component>
    </div>
  </div>
</template>

<style scoped>
.cards-head {
  --tick: 0;
  display: flex;
  min-height: 40px;
  align-items: center;
  font-size: 13px;
  color: var(--ink-muted);
}

.cards-head:hover {
  --tick: 1;
}

.cards-head__gap {
  width: 48px;
  flex-shrink: 0;
}

.cards-head__columns {
  display: grid;
  min-width: 0;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) 110px;
  align-items: center;
  gap: 0 20px;
  padding-inline-end: 20px;
}

.cards-head__columns > * {
  display: flex;
  min-height: 39px;
  align-items: center;
  gap: 4px;
}

.cards-head__columns > button:hover,
.cards-head__columns > [aria-pressed='true'] {
  color: var(--ink);
}

.cards-head__due {
  justify-content: flex-end;
}

@media (hover: none) {
  .cards-head {
    --tick: 0;
  }
}

@media (max-width: 720px) {
  .cards-head__gap {
    width: 40px;
  }

  .cards-head__columns {
    grid-template-columns: minmax(0, 1fr) auto;
    padding-inline-end: 14px;
  }

  .cards-head__columns > .cards-head__meaning {
    display: none;
  }
}

@media (max-width: 640px) {
  .cards-head {
    min-height: 44px;
  }

  .cards-head__columns {
    padding-inline-end: 16px;
  }

  .cards-head__columns > * {
    min-height: 43px;
  }
}
</style>
