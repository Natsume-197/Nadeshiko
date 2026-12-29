<script setup lang="ts" generic="State extends string, Order extends string">
import { mdiSort } from '@mdi/js';

/** What to look for among the words, and in what order: as in the cards of the study pages. */
const props = defineProps<{
  states: ReadonlyArray<{ value: State; label: string; count: number; colour?: string }>;
  sources: ReadonlyArray<{ value: string; label: string }>;
  orders: ReadonlyArray<{ value: Order; label: string }>;
}>();
const query = defineModel<string>('query', { required: true });
const state = defineModel<State>('state', { required: true });
const source = defineModel<string>('source', { required: true });
const order = defineModel<Order>('order', { required: true });

const { t } = useI18n();
const { formatNumber } = useFormat();

/** With how many there are, for where there is no room to have them all in sight. */
const named = computed(() =>
  props.states.map(({ value, label, count }) => ({ value, label: `${label} · ${formatNumber(count)}` })),
);
</script>

<template>
  <div class="word-filters">
    <StudySearchBox v-model="query" :label="t('vocabulary.wordsTable.searchPlaceholder')" :placeholder="t('vocabulary.wordsTable.searchPlaceholder')" test-id="vocabulary-search">
      <template #picks>
        <div class="word-filters__state">
          <StudySelect v-model="state" :name="t('vocabulary.wordsTable.colState')" :options="named" align="start" test-id="vocabulary-state" />
        </div>
        <div class="word-filters__source">
          <StudySelect v-model="source" :name="t('vocabulary.wordsTable.colSource')" :options="sources" test-id="vocabulary-source" />
        </div>
      </template>
      <template #menus>
        <StudyMoreMenu id="nd-vocabulary-order" :label="t('mining.leeches.order')" :icon="mdiSort" :button-class="order === orders[0]?.value ? 'nd-study-icon' : 'nd-study-icon is-on'" test-id="vocabulary-order">
          <StudyMenuItem v-for="one in orders" :key="one.value" :text="one.label" :chosen="one.value === order" @click="order = one.value" />
        </StudyMoreMenu>
      </template>
    </StudySearchBox>
    <div class="word-filters__line">
      <fieldset class="word-filters__states" :aria-label="t('vocabulary.wordsTable.colState')">
        <button v-for="one in states" :key="one.value" type="button" class="nd-study-state" :aria-pressed="one.value === state" @click="state = one.value">
          <i v-if="one.colour" :style="{ background: one.colour }" />
          <span>{{ one.label }}</span>
          <small>{{ formatNumber(one.count) }}</small>
        </button>
      </fieldset>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.word-filters__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  padding-block: 12px;
}

.word-filters__states {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 2px;
}

.word-filters__states i {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
}

.word-filters__state {
  display: none;
}

.word-filters__source {
  display: flex;
  max-width: 260px;
  min-width: 0;
}

/* There the states are in a menu. */
@media (max-width: 720px) {
  .word-filters__states {
    display: none;
  }

  .word-filters__state {
    display: flex;
    min-width: 0;
    flex-shrink: 0;
  }

  .word-filters__source {
    max-width: none;
  }
}
</style>
