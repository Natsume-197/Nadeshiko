<script setup lang="ts">
import {
  mdiAlertOutline,
  mdiArrowDown,
  mdiArrowUp,
  mdiChevronDown,
  mdiFilterVariant,
  mdiMagnify,
  mdiSort,
} from '@mdi/js';
import type { CardDeck } from '~/composables/useCardDecks';
import {
  CARD_FILTERS,
  CARD_MARKS,
  CARD_ORIGINS,
  CARD_SORTS,
  type CardListing,
  type CardPage,
  isStanding,
} from '~/utils/studyCards';

/** What to look for in the list, and in what order. */
const props = defineProps<{ listing: CardListing; decks: CardDeck[]; found: CardPage | null }>();
const emit = defineEmits<{ change: [change: Partial<CardListing>] }>();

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
    chosen: filter === props.listing.filter,
  })),
);
const state = computed(() => ({
  name: t(`study.cards.filter.${props.listing.filter}`),
  count: countOf(props.found?.counts[props.listing.filter]),
}));

const leeches = computed(() => props.listing.mark === 'slipping');
const removed = computed(() => props.listing.filter === 'removed');
/** The leeches are with the states. */
const marks = computed(() => [
  ...CARD_MARKS.filter((mark) => mark !== 'slipping').map((mark) => ({
    name: t(`study.cards.mark.${mark}`),
    count: countOf(props.found?.marks[mark]),
    chosen: props.listing.mark === mark,
    id: mark as string,
    change: { mark: props.listing.mark === mark ? null : mark },
  })),
  {
    name: t('study.cards.filter.removed'),
    count: countOf(props.found?.counts.removed),
    chosen: removed.value,
    id: 'removed',
    change: { filter: removed.value ? ('all' as const) : ('removed' as const) },
  },
]);
const origins = computed(() =>
  CARD_ORIGINS.filter((from) => props.listing.from === from || (props.found?.origins[from] ?? 0) > 0).map((from) => ({
    from,
    name: t(`study.cards.from.${from}`),
    count: countOf(props.found?.origins[from]),
    chosen: props.listing.from === from,
  })),
);
const filtered = computed(
  () => (props.listing.mark !== null && !leeches.value) || props.listing.from !== null || removed.value,
);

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
  <div class="cards-search nd-study-box">
    <label class="cards-search__text">
      <UiBaseIcon :path="mdiMagnify" w="w-5" h="h-5" :size="20" class="cards-search__icon" />
      <span class="sr-only">{{ t('study.cards.search') }}</span>
      <input
        v-model="text"
        type="search"
        :placeholder="t('study.cards.searchHint')"
        maxlength="100"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="search"
        data-testid="study-cards-search"
      />
    </label>
    <div class="cards-search__picks">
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
        </StudyMoreMenu>
      </div>
      <div v-if="decks.length > 1" class="cards-search__deck">
        <StudySelect v-model="deck" :name="t('study.decks.deck')" :options="places" test-id="study-cards-deck" />
      </div>
    </div>
    <div class="cards-search__menus">
      <StudyMoreMenu
        id="nd-study-cards-filters"
        :label="t('study.cards.filters')"
        :icon="mdiFilterVariant"
        :button-class="filtered ? 'nd-study-icon is-on' : 'nd-study-icon'"
        test-id="study-cards-filters"
      >
        <StudyMenuItem v-for="one in marks" :key="one.id" :text="one.name" :end="one.chosen ? undefined : one.count" :chosen="one.chosen" :data-testid="`study-mark-${one.id}`" @click="emit('change', one.change)" />
        <template v-if="origins.length > 0">
          <hr class="nd-menu-divider" />
          <p class="cards-search__group">{{ t('study.cards.from.label') }}</p>
          <StudyMenuItem v-for="one in origins" :key="one.from" :text="one.name" :end="one.chosen ? undefined : one.count" :chosen="one.chosen" :data-testid="`study-from-${one.from}`" @click="emit('change', { from: one.chosen ? null : one.from })" />
        </template>
      </StudyMoreMenu>
      <!-- The words to come are in the order they come. -->
      <StudyMoreMenu v-if="listing.filter !== 'next'" id="nd-study-cards-order" :label="t('study.cards.sort.label')" :icon="mdiSort" button-class="nd-study-icon" test-id="study-cards-sort">
        <StudyMenuItem v-for="one in orders" :key="one.sort" :text="one.name" :chosen="one.chosen" :mark="listing.back ? mdiArrowDown : mdiArrowUp" :data-testid="`study-sort-${one.sort}`" @click="emit('change', one.change)" />
      </StudyMoreMenu>
    </div>
  </div>
</template>

<style scoped>
.cards-search {
  display: flex;
  min-height: 54px;
  align-items: center;
  gap: 8px;
  padding: 0 14px 0 20px;
}

.cards-search__text {
  display: flex;
  min-width: 0;
  height: 44px;
  flex: 1;
  align-items: center;
  gap: 12px;
  color: var(--ink-faint);
}

.cards-search__text:focus-within {
  color: var(--ink);
}

.cards-search__text input {
  min-width: 0;
  flex: 1;
  outline: none;
  background: none;
  font-size: 15px;
  color: var(--ink);
}

.cards-search__text input::placeholder {
  color: var(--ink-faint);
}

.cards-search__text input::-webkit-search-cancel-button {
  display: none;
}

.cards-search__icon {
  flex-shrink: 0;
}

.cards-search__picks,
.cards-search__menus {
  display: flex;
  min-width: 0;
  gap: 8px;
}

.cards-search__state {
  display: none;
}

.cards-search__deck {
  display: flex;
  max-width: 260px;
  min-width: 0;
}

.cards-search__picks :deep(.nd-study-select) {
  border-color: transparent;
  background: none;
}

.cards-search__picks :deep(.nd-study-select:hover),
.cards-search__picks :deep([aria-expanded='true']) {
  background: var(--surface-lift);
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

.cards-search :deep(.is-on) {
  background: var(--lift-strong);
  color: var(--ink);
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
  .cards-search {
    flex-wrap: wrap;
    gap: 0 8px;
    padding: 4px 14px 8px;
  }

  .cards-search__text {
    flex-basis: 100%;
  }

  .cards-search__picks {
    flex: 1 1 50%;
    margin-inline-start: -12px;
  }

  .cards-search__state {
    display: flex;
    min-width: min-content;
    flex-shrink: 999;
  }

  .cards-search__deck {
    max-width: none;
  }
}

/* On a phone each of them is a surface of its own. */
@media (max-width: 640px) {
  .cards-search {
    min-height: 0;
    padding: 0;
    border-radius: 0;
    background: none;
  }

  .cards-search__text {
    height: 48px;
    margin-bottom: 10px;
    padding-inline: 16px;
    border-radius: 14px;
    background: var(--study-panel);
  }

  .cards-search__text input {
    font-size: 16px;
  }

  .cards-search__picks {
    margin-inline-start: 0;
  }

  .cards-search__picks :deep(.nd-study-select) {
    height: 42px;
    padding-inline: 14px 10px;
    border-radius: 12px;
    background: var(--study-panel);
    font-weight: 500;
    color: var(--ink);
  }

  .cards-search :deep(.nd-study-icon) {
    width: 42px;
    height: 42px;
  }

  .cards-search__group {
    padding: 8px 16px 6px;
  }
}

@media (max-width: 350px) {
  .cards-search :deep(.nd-study-icon) {
    width: 38px;
  }
}
</style>
