<script setup lang="ts">
import { axisTop, BUTTON_KINDS, KINDS, sideText, type StudyStats } from '~/utils/studyStats';
import { toneOf } from '~/utils/studyTones';

/** How often each button was pressed, by what the cards were. */
const props = defineProps<{ buttons: StudyStats['buttons'] }>();

const { t, locale } = useI18n();
const { formatPercent } = useFormat();
const { cards } = useDayTexts(() => 0);

/** Who answers with two buttons sees those. */
const pressed = computed(() => {
  const isFour = BUTTON_KINDS.some((kind) => props.buttons[kind][1] > 0 || props.buttons[kind][3] > 0);
  return isFour
    ? (['again', 'hard', 'good', 'easy'] as const).map((name, i) => ({ i, name: t(`study.review.${name}`) }))
    : [
        { i: 0, name: t('study.review.failed') },
        { i: 2, name: t('study.review.knew') },
      ];
});
const picked = reactive<Record<(typeof BUTTON_KINDS)[number], number | null>>({ learning: null, young: null, mature: null });
const groups = computed(() =>
  BUTTON_KINDS.map((kind) => {
    const name = t(KINDS[kind].name);
    const counts = pressed.value.map((button) => ({ ...button, count: props.buttons[kind][button.i] ?? 0 }));
    const all = counts.reduce((sum, { count }) => sum + count, 0);
    return {
      kind,
      name,
      all,
      share: all > 0 ? formatPercent(Math.round((1 - props.buttons[kind][0] / all) * 100) / 100) : '–',
      bars: counts.map(({ i, count }) => [[count, toneOf('ease', i / 3)] as const]),
      texts: counts.map((button) => `${name} · ${button.name} · ${cards(button.count)}`),
    };
  }),
);
const top = computed(() => axisTop(Object.values(props.buttons).flat()));
/** About as wide as the numbers beside the first one. */
const scale = computed(() => Math.max(27, sideText(top.value, top.value, locale.value).length * 6.5) + 7);
const said = computed(() => {
  const group = groups.value.find(({ kind }) => picked[kind] !== null);
  return group ? group.texts[picked[group.kind] ?? 0] : null;
});
</script>

<template>
  <StudyStatsCard :title="t('study.stats.buttons.title')" :picked="said" :empty="groups.every(({ all }) => all === 0)" data-testid="study-stats-buttons">
    <div class="buttons" :style="{ '--scale': `${scale}px` }">
      <div v-for="{ kind, name, share, bars, texts } in groups" :key="kind">
        <StudyBars v-model:picked="picked[kind]" class="buttons__bars" :name="name" :bars="bars" :texts="texts" :top="top" :labels="pressed.map((button) => button.name)" />
        <p>
          <span>{{ name }}</span>
          <i18n-t keypath="study.stats.right" tag="span" scope="global"><template #share><b>{{ share }}</b></template></i18n-t>
        </p>
      </div>
    </div>
  </StudyStatsCard>
</template>

<style scoped>
/* The first one has the scale of all three beside it. */
.buttons {
  display: grid;
  grid-template-columns: calc((100% - 24px - var(--scale)) / 3 + var(--scale)) repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.buttons__bars {
  --bars-gap: 3px;
}

.buttons__bars :deep(.bars__labels) {
  font-size: 10px;
}

.buttons p {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  column-gap: 4px;
  margin-top: 6px;
  font-size: 12px;
  line-height: 18px;
  color: var(--ink-muted);
}

.buttons b {
  font-weight: 600;
  color: var(--ink);
}

@media (min-width: 641px) {
  .buttons > :not(:first-child) :deep(.bars) {
    grid-template-columns: minmax(0, 1fr);
  }

  .buttons > :not(:first-child) :deep(.bars__scale) {
    display: none;
  }

  .buttons > :not(:first-child) :deep(.bars__labels) {
    grid-column: 1;
  }
}

@media (max-width: 640px) {
  .buttons {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }

  .buttons__bars {
    --bars-height: 70px;
  }
}
</style>
