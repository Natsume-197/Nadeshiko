<script setup lang="ts">
import { mdiClose, mdiFolderMoveOutline, mdiSelectAll } from '@mdi/js';
import type { CardActions } from '~/composables/useCardActions';
import { useCardChanges } from '~/composables/useCardChanges';
import { usePhone } from '~/composables/usePhone';
import {
  CARDS_PER_REQUEST,
  CHANGES_FOR,
  type CardChange,
  type CardFilter,
  firstClickOnly,
  MAX_LISTED_KEYS,
} from '~/utils/studyCards';

/** What to do with the cards that the reader picked, in the place of the names of the columns. */
const props = defineProps<{
  selected: number;
  /** How many of the list can be picked. */
  total: number;
  /** Of those on screen, whether all of them are picked, or some. */
  whole: boolean;
  some: boolean;
  filter: CardFilter;
  actions: CardActions;
  hasDecks: boolean;
  hasKanji?: boolean;
}>();
const emit = defineEmits<{ act: [action: CardChange]; deck: []; page: [on: boolean]; all: []; clear: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const { lookOf } = useCardChanges();
const isPhone = usePhone();
const { progress } = props.actions;

/** A few cards are done before a line could be read. */
const working = computed(() => ((progress.value?.total ?? 0) > CARDS_PER_REQUEST ? progress.value : null));
const workingText = computed(() =>
  t('study.cards.progress', {
    done: formatNumber(working.value?.done),
    total: formatNumber(working.value?.total),
  }),
);

/** The first two are in sight, and the rest in the menu. */
const looks = computed(() =>
  CHANGES_FOR[props.filter]
    .filter((action) => !props.hasKanji || (action !== 'known' && action !== 'ignore'))
    .map((action) => lookOf(action, props.selected)),
);
const canMove = computed(() => props.hasDecks && props.filter !== 'removed' && props.filter !== 'next');

const canPickAll = computed(() => props.whole && props.selected < Math.min(props.total, MAX_LISTED_KEYS));
const all = computed(() =>
  props.total > MAX_LISTED_KEYS
    ? t('study.cards.selectFirst', { count: formatNumber(MAX_LISTED_KEYS) })
    : t('study.cards.selectAll', { count: formatNumber(props.total) }),
);
const hasMore = computed(() => looks.value.length > 2 || (isPhone.value && canPickAll.value));
</script>

<template>
  <!-- biome-ignore lint/a11y/useKeyWithClickEvents: it only stops the second click of a double click -->
  <section class="cards-picked" :aria-label="t('study.cards.actions')" data-testid="study-cards-bar" @click.capture="firstClickOnly">
    <div v-if="working" class="cards-picked__working">
      <p>{{ workingText }}</p>
      <progress class="nd-progress" :value="working.done" :max="working.total" :aria-label="workingText" />
    </div>
    <template v-else>
      <StudyCardsTick :checked="whole" :some="some && !whole" :label="t('study.cards.selectPage')" test-id="study-select-page" @pick="emit('page', $event)" />
      <p class="cards-picked__count" data-testid="study-cards-selected">{{ t('study.cards.selected', { count: formatNumber(selected) }, selected) }}</p>
      <button v-if="canPickAll && !isPhone" type="button" class="cards-picked__all" data-testid="study-select-all" @click="emit('all')">{{ all }}</button>
      <div class="cards-picked__actions">
        <button v-for="look in looks.slice(0, 2)" :key="look.action" type="button" class="cards-picked__action" :aria-label="look.name" :title="isPhone ? look.name : undefined" :disabled="progress !== null" :data-testid="`study-cards-${look.action}`" @click="emit('act', look.action)">
          <UiBaseIcon :path="look.icon" w="w-[18px]" h="h-[18px]" :size="18" />
          <span class="cards-picked__name">{{ look.name }}</span>
        </button>
        <button v-if="canMove" type="button" class="cards-picked__action" :aria-label="t('study.cards.deck.action')" :title="isPhone ? t('study.cards.deck.action') : undefined" :disabled="progress !== null" data-testid="study-cards-deck-change" @click="emit('deck')">
          <UiBaseIcon :path="mdiFolderMoveOutline" w="w-[18px]" h="h-[18px]" :size="18" />
          <span class="cards-picked__name">{{ t('study.cards.deck.action') }}</span>
        </button>
        <StudyMoreMenu v-if="hasMore" id="nd-study-cards-more" :label="t('study.review.more')" :disabled="progress !== null" test-id="study-cards-more">
          <StudyMenuItem v-if="canPickAll && isPhone" :icon="mdiSelectAll" :text="all" data-testid="study-select-all" @click="emit('all')" />
          <template v-for="look in looks.slice(2)" :key="look.action">
            <hr v-if="look.action === 'remove'" class="nd-menu-divider" />
            <StudyMenuItem :icon="look.icon" :text="look.name" :danger="look.action === 'remove'" :data-testid="`study-cards-${look.action}`" @click="emit('act', look.action)" />
          </template>
        </StudyMoreMenu>
        <button type="button" class="nd-study-icon" :aria-label="t('study.cards.clear')" :title="t('study.cards.clear')" data-testid="study-select-none" @click="emit('clear')">
          <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" :size="20" />
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.cards-picked {
  display: flex;
  min-height: 40px;
  align-items: center;
  padding-inline-end: 10px;
  font-size: 14px;
}

.cards-picked__count {
  min-width: 0;
  font-weight: 600;
  line-height: 1.25;
}

.cards-picked__all {
  margin-inline-start: 14px;
  text-align: start;
  line-height: 1.25;
  color: var(--ink-muted);
}

.cards-picked__all:hover {
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.cards-picked__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  margin-inline-start: auto;
}

.cards-picked__action {
  display: flex;
  height: 32px;
  align-items: center;
  gap: 7px;
  padding-inline: 9px;
  border-radius: 8px;
  white-space: nowrap;
}

.cards-picked__action:hover:not(:disabled) {
  background: var(--surface-lift);
}

.cards-picked__action:disabled {
  opacity: 0.5;
}

.cards-picked__working {
  display: grid;
  flex: 1;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding-inline: 20px 10px;
  font-variant-numeric: tabular-nums;
}

.cards-picked__working .nd-progress {
  --progress-time: 0.2s;
  width: 100%;
}

/* Only their icons. */
@media (max-width: 720px) {
  .cards-picked {
    padding-inline-end: 4px;
  }

  .cards-picked__action {
    width: 36px;
    justify-content: center;
    padding: 0;
  }

  .cards-picked__name {
    display: none;
  }
}

@media (max-width: 640px) {
  .cards-picked {
    min-height: 44px;
  }

  .cards-picked__action,
  .cards-picked :deep(.nd-study-icon) {
    width: 38px;
    height: 40px;
    color: var(--ink);
  }
}

@media (max-width: 350px) {
  .cards-picked__actions {
    gap: 0;
  }

  .cards-picked__action,
  .cards-picked :deep(.nd-study-icon) {
    width: 32px;
  }

  .cards-picked__count {
    font-size: 13px;
  }
}
</style>
