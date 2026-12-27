<script setup lang="ts">
import { mdiClose } from '@mdi/js';
import { CARD_FILTERS, type CardListing, type CardPage, isStanding } from '~/utils/studyCards';

/** The states a card can be in, each with how many there are, and under them what else the list is narrowed to. */
const props = defineProps<{
  listing: CardListing;
  found: CardPage | null;
  /** The name of the source whose words it shows. */
  source: string;
}>();
const emit = defineEmits<{ change: [change: Partial<CardListing>] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();

/** The lists there are and the states of a card, which stay together when there is no room for both in a line. */
const lists = CARD_FILTERS.filter((filter) => !isStanding(filter) && filter !== 'removed');
const standings = CARD_FILTERS.filter(isStanding);

const chosen = computed(() => {
  const { filter, mark, from, source } = props.listing;
  return [
    ...(filter === 'removed'
      ? [{ id: 'removed', name: t('study.cards.filter.removed'), without: { filter: 'all' as const } }]
      : []),
    ...(mark ? [{ id: mark as string, name: t(`study.cards.mark.${mark}`), without: { mark: null } }] : []),
    ...(from ? [{ id: from as string, name: t(`study.cards.from.${from}`), without: { from: null } }] : []),
    ...(source === null || !props.source ? [] : [{ id: 'source', name: props.source, without: { source: null } }]),
  ];
});
</script>

<template>
  <div class="cards-chips">
    <fieldset class="cards-chips__states" :class="{ 'is-waiting': !found }" :aria-label="t('study.cards.show')">
      <div v-for="group in [lists, standings]" :key="group[0]" class="cards-chips__group">
        <button
          v-for="filter in group"
          :key="filter"
          type="button"
          class="cards-chips__state"
          :aria-pressed="filter === listing.filter"
          :data-testid="`study-filter-${filter}`"
          @click="emit('change', { filter })"
        >
          <StudyCardsDot v-if="isStanding(filter)" :standing="filter" />
          {{ t(`study.cards.filter.${filter}`) }}
          <small v-if="found">{{ formatNumber(found.counts[filter]) }}</small>
        </button>
      </div>
    </fieldset>
    <div v-if="chosen.length > 0" class="cards-chips__chosen">
      <button
        v-for="one in chosen"
        :key="one.id"
        type="button"
        class="cards-chips__one"
        :aria-label="t('study.cards.without', { name: one.name })"
        :title="t('study.cards.without', { name: one.name })"
        :data-testid="`study-without-${one.id}`"
        @click="emit('change', one.without)"
      >
        <span>{{ one.name }}</span>
        <UiBaseIcon :path="mdiClose" w="w-4" h="h-4" :size="16" class="cards-chips__off" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.cards-chips {
  padding-bottom: 12px;
}

.cards-chips__states {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 2px;
  padding-top: 12px;
}

.cards-chips__group {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 2px;
}

/* Their numbers would move them when they come. */
.cards-chips__states.is-waiting {
  visibility: hidden;
}

.cards-chips__state {
  display: flex;
  height: 32px;
  align-items: center;
  gap: 6px;
  padding-inline: 9px;
  border-radius: 8px;
  font-size: 14px;
  white-space: nowrap;
  color: var(--ink-muted);
}

.cards-chips__state:hover {
  color: var(--ink);
}

.cards-chips__state small {
  font-size: 13px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.cards-chips__state[aria-pressed='true'] {
  background: var(--lift-strong);
  font-weight: 600;
  color: var(--ink);
}

.cards-chips__state[aria-pressed='true'] small {
  color: var(--ink-muted);
}

.cards-chips__chosen {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 8px;
}

.cards-chips__one {
  display: inline-flex;
  max-width: 100%;
  min-height: 28px;
  align-items: center;
  gap: 6px;
  padding: 2px 8px 2px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  font-size: 13px;
  color: var(--ink);
}

.cards-chips__one:hover {
  background: var(--surface-lift);
}

.cards-chips__one span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cards-chips__off {
  flex-shrink: 0;
  color: var(--ink-faint);
}

/* There they are in a menu. */
@media (max-width: 720px) {
  .cards-chips__states {
    display: none;
  }

  .cards-chips__chosen {
    padding-top: 12px;
  }

  .cards-chips__one {
    min-height: 34px;
    padding-inline: 12px 10px;
    font-size: 14px;
  }
}

@media (max-width: 640px) {
  .cards-chips__one {
    border-color: transparent;
    background: var(--study-panel);
  }
}
</style>
