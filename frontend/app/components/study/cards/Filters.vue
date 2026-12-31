<script setup lang="ts">
import { mdiAlertOutline, mdiArrowDown, mdiArrowUp, mdiChevronDown, mdiFilterVariant, mdiSort } from '@mdi/js';
import type { CardDeck } from '~/composables/useCardDecks';
import {
  CARD_FILTERS,
  CARD_ORIGINS,
  CARD_SORTS,
  type CardListing,
  type CardPage,
  isStanding,
} from '~/utils/studyCards';

/** What to look for in the list, and in what order. */
const props = defineProps<{
  listing: CardListing;
  decks: CardDeck[];
  found: CardPage | null;
  /** Of an admin: how many words of the source our model changed, and whether the list shows them. */
  changed?: { count: number; isOn: boolean };
}>();
const emit = defineEmits<{ change: [change: Partial<CardListing>]; changed: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();

const text = ref(props.listing.q);
let typing: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(typing));
watch(text, (value) => {
  clearTimeout(typing);
  typing = undefined;
  if (value.trim() === props.listing.q) return;
  typing = setTimeout(() => {
    typing = undefined;
    emit('change', { q: value.trim() });
  }, 250);
});
watch(
  () => props.listing.q,
  (q) => {
    // While the address changes, the reader may have typed on.
    if (!typing && q !== text.value.trim()) text.value = q;
  },
);

const deck = computed({ get: () => props.listing.deck, set: (value) => emit('change', { deck: value }) });
const places = computed(() => [
  { value: null, label: t('study.cards.deck.any') },
  ...props.decks.map(({ id, name }) => ({ value: id, label: name })),
]);

const countOf = (count: number | undefined) => (count === undefined ? '' : formatNumber(count));
/** The states, for where there is no room to have them all in sight. */
const states = computed(() =>
  CARD_FILTERS.filter((filter) => filter !== 'removed').map((filter) => ({
    filter,
    name: t(`study.cards.filter.${filter}`),
    count: countOf(props.found?.counts[filter]),
    chosen: filter === props.listing.filter && !props.changed?.isOn,
  })),
);
const state = computed(() =>
  props.changed?.isOn
    ? { name: t('study.cards.changed.title'), count: countOf(props.changed.count) }
    : {
        name: t(`study.cards.filter.${props.listing.filter}`),
        count: countOf(props.found?.counts[props.listing.filter]),
      },
);

const leeches = computed(() => props.listing.mark === 'slipping');
const removed = computed(() => props.listing.filter === 'removed');
const origins = computed(() =>
  CARD_ORIGINS.filter((from) => props.listing.from === from || (props.found?.origins[from] ?? 0) > 0).map((from) => ({
    from,
    name: t(`study.cards.from.${from}`),
    count: countOf(props.found?.origins[from]),
    chosen: props.listing.from === from,
  })),
);
const filtered = computed(() => props.listing.from !== null || removed.value);

/** The one there is, chosen again, turns it round. */
const orders = computed(() =>
  CARD_SORTS.map((sort) => {
    const chosen = sort === props.listing.sort;
    return {
      sort,
      name: t(`study.cards.sort.${sort}`),
      chosen,
      change: { sort, back: chosen && !props.listing.back },
    };
  }),
);
</script>

<template>
  <StudySearchBox v-model="text" :label="t('study.cards.search')" :placeholder="t('study.cards.searchHint')" test-id="study-cards-search">
    <template #picks>
      <div class="cards-search__state">
        <StudyMoreMenu id="nd-study-cards-state" :label="`${t('study.cards.show')}: ${state.name}`" button-class="nd-study-select" test-id="study-cards-state">
          <template #button>
            <span class="cards-search__what">
              <span class="cards-search__now">{{ state.name }}</span>
              <small class="cards-search__count">{{ state.count }}</small>
            </span>
            <UiBaseIcon :path="mdiChevronDown" w="w-4" h="h-4" :size="18" class="cards-search__down" />
          </template>
          <StudyMenuItem v-for="one in states" :key="one.filter" :text="one.name" :end="one.chosen ? undefined : one.count" :chosen="one.chosen" @click="emit('change', { filter: one.filter })">
            <span class="cards-search__dot"><StudyCardsDot v-if="isStanding(one.filter)" :standing="one.filter" /></span>
          </StudyMenuItem>
          <hr class="nd-menu-divider" />
          <StudyMenuItem :text="t('study.cards.leeches')" :end="leeches ? undefined : countOf(found?.marks.slipping)" :chosen="leeches" data-testid="study-state-slipping" @click="emit('change', { mark: leeches ? null : 'slipping' })">
            <span class="cards-search__dot"><UiBaseIcon :path="mdiAlertOutline" w="w-4" h="h-4" :size="15" class="cards-search__alert" /></span>
          </StudyMenuItem>
          <StudyMenuItem v-if="changed && changed.count > 0" :text="t('study.cards.changed.title')" :end="changed.isOn ? undefined : countOf(changed.count)" :chosen="changed.isOn" data-testid="study-state-changed" @click="emit('changed')">
            <span class="cards-search__dot" />
          </StudyMenuItem>
        </StudyMoreMenu>
      </div>
      <!-- What our model changed is of one title, and has its own order. -->
      <div v-if="decks.length > 1 && !changed?.isOn" class="cards-search__deck">
        <StudySelect v-model="deck" :name="t('study.decks.deck')" :options="places" test-id="study-cards-deck" />
      </div>
    </template>
    <template #menus>
      <StudyMoreMenu
        id="nd-study-cards-filters"
        :label="t('study.cards.filters')"
        :icon="mdiFilterVariant"
        :button-class="filtered ? 'nd-study-icon is-on' : 'nd-study-icon'"
        test-id="study-cards-filters"
      >
        <StudyMenuItem :text="t('study.cards.filter.removed')" :end="removed ? undefined : countOf(found?.counts.removed)" :chosen="removed" data-testid="study-mark-removed" @click="emit('change', { filter: removed ? 'all' : 'removed' })" />
        <template v-if="origins.length > 0">
          <hr class="nd-menu-divider" />
          <p class="cards-search__group">{{ t('study.cards.from.label') }}</p>
          <StudyMenuItem v-for="one in origins" :key="one.from" :text="one.name" :end="one.chosen ? undefined : one.count" :chosen="one.chosen" :data-testid="`study-from-${one.from}`" @click="emit('change', { from: one.chosen ? null : one.from })" />
        </template>
      </StudyMoreMenu>
      <!-- The words to come are in the order they come. -->
      <StudyMoreMenu v-if="listing.filter !== 'next' && !changed?.isOn" id="nd-study-cards-order" :label="t('study.cards.sort.label')" :icon="mdiSort" button-class="nd-study-icon" test-id="study-cards-sort">
        <StudyMenuItem v-for="one in orders" :key="one.sort" :text="one.name" :chosen="one.chosen" :mark="listing.back ? mdiArrowDown : mdiArrowUp" :data-testid="`study-sort-${one.sort}`" @click="emit('change', one.change)" />
      </StudyMoreMenu>
    </template>
  </StudySearchBox>
</template>

<style scoped>
.cards-search__state {
  display: none;
}

.cards-search__deck {
  display: flex;
  max-width: 260px;
  min-width: 0;
}

/* Where both do not fit, how many there are goes to a second line that nobody sees. */
.cards-search__what {
  display: flex;
  min-width: 0;
  height: 18px;
  flex: 1;
  flex-wrap: wrap;
  column-gap: 7px;
  overflow: hidden;
}

.cards-search__now {
  white-space: nowrap;
}

.cards-search__down {
  flex-shrink: 0;
}

.cards-search__count {
  font-size: 13px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.cards-search__dot {
  display: grid;
  width: 8px;
  flex-shrink: 0;
  place-items: center;
  /* What is wider, such as the icon of the leeches, goes over both sides. */
  justify-content: center;
}

.cards-search__alert {
  color: var(--study-learn);
}

.cards-search__group {
  padding: 6px 12px 4px;
  font-size: 13px;
  color: var(--ink-faint);
}

@media (max-width: 720px) {
  .cards-search__state {
    display: flex;
    min-width: min-content;
    flex-shrink: 999;
  }

  .cards-search__deck {
    max-width: none;
  }
}

@media (max-width: 640px) {
  .cards-search__group {
    padding: 8px 16px 6px;
  }
}
</style>
