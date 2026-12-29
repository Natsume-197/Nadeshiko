<script setup lang="ts">
import { mdiAlertOutline, mdiEarHearing, mdiPause } from '@mdi/js';
import { parseStudyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { canSelectCard, formatDueIn, type ListedCard } from '~/utils/studyCards';

/** One card of the list. Its link opens the card over the list. */
const props = defineProps<{
  card: ListedCard;
  /** Its place among the words to come. */
  place?: string;
  /** The reader is picking cards, so every row shows its box. */
  picking?: boolean;
}>();
const selected = defineModel<boolean>('selected', { required: true });

const { t, locale } = useI18n();
const route = useRoute();

/** One of their Anki can't be changed here, so there is nothing to pick it for. */
const canPick = computed(() => canSelectCard(props.card.key, props.card.standing === 'next'));
const reading = computed(() => (props.card.reading === props.card.headword ? null : props.card.reading));
const kind = computed(() => parseStudyCardKey(props.card.key)?.kind);
const isByEar = computed(() => kind.value === 'listening');
const isPaused = computed(() => props.card.standing === 'paused');
const due = computed(() => (props.card.dueIn === null ? '—' : formatDueIn(props.card.dueIn, locale.value)));

// With a finger, staying on a card begins to pick, and from there on every one that is touched is picked.
const { clickCapture, ...touch } = useLongPress(
  () => {
    if (canPick.value) selected.value = true;
  },
  () => {
    if (!props.picking || !canPick.value) return false;
    selected.value = !selected.value;
    return true;
  },
);
</script>

<template>
  <li class="card-row" :class="{ 'is-picked': selected, 'is-picking': picking }">
    <StudyCardsTick v-if="canPick" :checked="selected" :label="t('study.cards.select', { word: card.headword })" :test-id="`study-select-${card.key}`" @pick="selected = $event">
      <small v-if="place" class="card-row__place">{{ place }}</small>
      <StudyCardsDot v-else :standing="card.standing" />
    </StudyCardsTick>
    <span v-else class="card-row__fixed">
      <small v-if="place" class="card-row__place">{{ place }}</small>
      <StudyCardsDot v-else :standing="card.standing" />
    </span>
    <NuxtLink
      :to="{ query: { ...route.query, card: card.key } }"
      class="card-row__link"
      draggable="false"
      :data-testid="`study-card-${card.key}`"
      v-on="touch"
      @click.capture="clickCapture"
    >
      <span class="card-row__word">
        <b lang="ja">{{ card.headword }}</b>
        <small v-if="reading" lang="ja">{{ reading }}</small>
        <UiBaseIcon v-if="card.slipping" :path="mdiAlertOutline" w="w-4" h="h-4" :size="15" class="card-row__slipping" role="img" :aria-label="t('study.cards.mark.slipping')" :title="t('study.cards.mark.slipping')" />
        <UiBaseIcon v-if="isByEar" :path="mdiEarHearing" w="w-4" h="h-4" :size="15" class="card-row__ear" role="img" :aria-label="t('study.listening.label')" :title="t('study.listening.label')" />
      </span>
      <span class="card-row__meaning">{{ kind === 'writing' || kind === 'recognition' ? t('study.kanji.' + kind) : card.meaning }}</span>
      <span v-if="isPaused" class="card-row__due is-paused">
        <UiBaseIcon :path="mdiPause" w="w-4" h="h-4" :size="15" />
        {{ t('study.cards.standing.paused') }}
      </span>
      <template v-else>
        <span class="card-row__due">{{ due }}</span>
        <span class="sr-only">{{ t(`study.cards.standing.${card.standing}`) }}</span>
      </template>
    </NuxtLink>
  </li>
</template>

<style scoped>
.card-row {
  --tick: 0;
  display: flex;
  border-bottom: 1px solid var(--study-line);
}

.card-row:last-child {
  border-bottom: 0;
}

.card-row:hover {
  --tick: 1;
  background: color-mix(in srgb, var(--ink) 3.5%, transparent);
}

.card-row.is-picking {
  --tick: 1;
}

.card-row.is-picked {
  background: var(--surface-lift);
}

.card-row__place {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.card-row__fixed {
  display: grid;
  width: 48px;
  flex-shrink: 0;
  place-items: center;
}

.card-row__link {
  display: grid;
  min-width: 0;
  min-height: 48px;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) 110px;
  align-items: center;
  gap: 0 20px;
  padding-inline-end: 20px;
  font-size: 14px;
  /* Staying on it picks it. */
  -webkit-touch-callout: none;
}

.card-row__link:focus-visible {
  outline-offset: -2px;
}

.card-row__word {
  display: flex;
  min-width: 0;
  align-items: baseline;
  white-space: nowrap;
}

.card-row__word b {
  min-width: 0;
  overflow: hidden;
  font-size: 18px;
  font-weight: 600;
  text-overflow: ellipsis;
}

.card-row__word small {
  min-width: 0;
  overflow: hidden;
  flex: 0 1000 auto;
  margin-inline-start: 10px;
  font-size: 13px;
  text-overflow: ellipsis;
  color: var(--ink-faint);
}

.card-row__slipping,
.card-row__ear {
  align-self: center;
  flex-shrink: 0;
  margin-inline-start: 8px;
}

.card-row__slipping {
  color: var(--study-learn);
}

.card-row__ear {
  color: var(--ink-faint);
}

.card-row__meaning {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-row__due {
  text-align: end;
  white-space: nowrap;
  color: var(--ink-muted);
}

.card-row__due.is-paused {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

@media (hover: none) {
  .card-row:hover:not(.is-picking) {
    --tick: 0;
  }

  .card-row:hover:not(.is-picked) {
    background: none;
  }

  /* While it picks, a finger that stays does not choose the text. */
  .card-row__link {
    user-select: none;
  }
}

/* What it means goes under the word. */
@media (max-width: 720px) {
  .card-row__fixed {
    width: 40px;
  }

  .card-row__link {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 2px 12px;
    padding: 9px 14px 10px 0;
  }

  .card-row__meaning {
    grid-row: 2;
    grid-column: 1 / -1;
    color: var(--ink-muted);
  }
}

@media (max-width: 640px) {
  .card-row__link {
    padding: 12px 16px 13px 0;
  }

  .card-row__word b {
    font-size: 19px;
    font-weight: 500;
  }
}
</style>
