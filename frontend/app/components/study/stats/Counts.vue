<script setup lang="ts">
import { CARD_COUNTS, type CardCount, type CardStats, KINDS } from '~/utils/studyStats';

/** How many cards there are of each kind. Each one leads to them. */
const props = defineProps<{ counts: CardStats['counts']; deck: number | null }>();

/** Browse has them among others, or not at all. */
const LISTED: Partial<Record<CardCount, CardCount | null>> = { relearning: 'learning', buried: null };

const { t } = useI18n();
const { formatNumber, formatPercent } = useFormat();
const localePath = useLocalePath();
const NuxtLink = resolveComponent('NuxtLink');

/** Said only when there are some. */
const RARE: readonly CardCount[] = ['known', 'buried'];

const total = computed(() => CARD_COUNTS.reduce((sum, kind) => sum + props.counts[kind], 0));
const kinds = computed(() => {
  let before = 0;
  return CARD_COUNTS.filter((kind) => !RARE.includes(kind) || props.counts[kind] > 0).map((kind) => {
    const count = props.counts[kind];
    const share = total.value > 0 ? count / total.value : 0;
    const filter = LISTED[kind] === undefined ? kind : LISTED[kind];
    const item = {
      kind,
      ...KINDS[kind],
      count,
      percent: formatPercent(Math.round(share * 1000) / 1000),
      to: filter && localePath({ path: '/study/cards', query: { filter, ...(props.deck === null ? {} : { deck: props.deck }) } }),
      /** Its part of the ring, in hundredths, with a gap after it unless it is all of it. */
      part: share === 1 ? 100 : Math.max(0.25, share * 100 - 0.4),
      before,
    };
    before += share * 100;
    return item;
  });
});
</script>

<template>
  <StudyStatsCard :title="t('study.stats.counts.title')" :empty="total === 0" data-testid="study-stats-counts">
    <template #side>{{ t('study.cards.count', { count: formatNumber(total) }, total) }}</template>
    <div class="counts">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <template v-for="{ kind, count, colour, part, before } in kinds" :key="kind">
          <circle v-if="count > 0" cx="50" cy="50" r="42" pathLength="100" :stroke="colour" :stroke-dasharray="`${part} 100`" :stroke-dashoffset="-before" />
        </template>
      </svg>
      <ul>
        <li v-for="{ kind, colour, name, count, percent, to } in kinds" :key="kind">
          <component :is="to ? NuxtLink : 'span'" :to="to || undefined" class="counts__line" :data-testid="`study-stats-counts-${kind}`">
            <i :style="{ background: colour }" /><span>{{ t(name) }}</span> <b>{{ formatNumber(count) }}</b> <small>{{ percent }}</small>
          </component>
        </li>
      </ul>
    </div>
  </StudyStatsCard>
</template>

<style scoped>
/* Where the longest name does not fit beside the ring, the list goes under it. */
.counts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 16px 26px;
  margin-block: auto;
}

.counts svg {
  width: 132px;
  flex-shrink: 0;
  transform: rotate(-90deg);
  fill: none;
  stroke-width: 14;
}

.counts ul {
  flex: 1 1 max-content;
  margin-inline: -8px;
}

.counts__line {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto 46px;
  align-items: center;
  gap: 10px;
  padding: 3px 8px;
  border-radius: 6px;
  font-size: 14px;
  line-height: 20px;
  color: var(--ink-muted);
}

.counts a:hover {
  background: var(--surface-lift);
  color: var(--ink);
}

.counts i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.counts b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

.counts small {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: end;
}

@media (max-width: 640px) {
  .counts {
    column-gap: 16px;
  }

  .counts svg {
    width: 112px;
  }

  .counts__line {
    padding-block: 5px;
  }
}
</style>
