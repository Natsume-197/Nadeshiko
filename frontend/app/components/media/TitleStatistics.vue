<script setup lang="ts">
import { mdiArrowLeft } from '@mdi/js';
import type { Media } from '@brigadasos/nadeshiko-sdk';
import type { Episode } from './EpisodeCoverageChart.vue';
import MediaInsightPlot from './MediaInsightPlot.vue';
import { useTitleInsights } from './titleInsights';

const props = defineProps<{
  media: Media;
  title: string;
  unitKey: string;
  backPath: string;
  episodes: Episode[];
  personal: boolean;
  profileKey?: string;
  titleCoverage?: number;
  embedded?: boolean;
}>();
const { t } = useI18n();
const ordered = computed(() => [...props.episodes].sort((a, b) => a.number - b.number));
const isSeries = computed(() => ordered.value.length > 1);
const size = 12;
const ranges = computed(() =>
  Array.from({ length: Math.ceil(ordered.value.length / size) }, (_, i) => {
    const start = i * size;
    const first = ordered.value[start]?.number;
    const last = ordered.value[start + size - 1]?.number ?? ordered.value.at(-1)?.number;
    return {
      value: start,
      label: t('coverageChart.range', {
        range: first === last ? String(first) : `${first}–${last}`,
        total: ordered.value.length,
      }),
    };
  }),
);
const start = ref(0);
const source = useTitleInsights({
  get publicId() {
    return props.media.publicId;
  },
  get profileKey() {
    return props.profileKey;
  },
});
const visible = computed(() => ordered.value.slice(start.value, start.value + size));
const episodePlots = ['understanding', 'reuse'] as const;
</script>
<template>
  <div data-testid="title-statistics" :class="embedded ? 'mt-4' : ''">
    <template v-if="!embedded">
      <NuxtLink
        :to="backPath"
        class="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
        data-testid="stats-back"
      >
        <UiBaseIcon :path="mdiArrowLeft" size="16" w="w-4" h="h-4" aria-hidden="true" />
        {{ t('mediaInsights.back', { title }) }}
      </NuxtLink>
      <div class="mb-5 flex items-center gap-3.5">
        <img
          v-if="media.coverUrl"
          :src="media.coverUrl"
          alt=""
          class="h-14 w-10 shrink-0 rounded-md object-cover sm:h-[67px] sm:w-[46px]"
        />
        <div class="min-w-0">
          <h1 class="text-xl font-bold text-ink sm:text-2xl">{{ t('mediaInsights.stats') }}</h1>
          <p class="mt-1 text-sm text-ink-muted [overflow-wrap:anywhere]">
            {{ title }} · {{ episodes.length }} {{ t(unitKey) }}
          </p>
        </div>
      </div>
    </template>

    <div
      v-if="source.failed.value"
      class="flex items-center gap-3 rounded-xl border border-hairline bg-card-background p-4 text-sm text-ink-muted sm:p-5"
    >
      {{ t('episodePrep.unavailable') }}
      <button type="button" class="nd-btn nd-btn-sm" @click="source.retry.value++">
        {{ t('episodePrep.retry') }}
      </button>
    </div>

    <div v-else class="space-y-4">
      <section class="min-w-0 rounded-xl border border-hairline bg-card-background p-4 sm:p-5">
        <MediaInsightPlot
          :source="source"
          :public-id="media.publicId"
          :profile-key="profileKey"
          :mine="titleCoverage"
          metric="ranked"
          :episodes="visible"
        />
      </section>

      <template v-if="isSeries">
        <div v-if="ranges.length > 1" class="flex justify-end">
          <UiSelectMenu
            v-model="start"
            :options="ranges"
            :label="t('coverageChart.selectRange')"
            size="sm"
            test-id="stats-range"
            align="end"
          />
        </div>
        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section
            v-for="metric in episodePlots"
            :key="metric"
            class="min-w-0 rounded-xl border border-hairline bg-card-background p-4 sm:p-5"
          >
            <MediaInsightPlot
              :source="source"
              :public-id="media.publicId"
              :profile-key="profileKey"
              :mine="titleCoverage"
              :metric="metric"
              :episodes="visible"
            />
          </section>
        </div>
      </template>
    </div>
  </div>
</template>
