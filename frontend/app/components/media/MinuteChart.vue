<script setup lang="ts">
import type { EpisodeMinutes } from '~~/server/api/media/insights/[publicId].get';
import { formatClock } from '~/utils/episodePrep';
import { mdiChevronLeft, mdiChevronRight } from '@mdi/js';
const props = defineProps<{ publicId: string; episode: number; profileKey?: string; duration: number }>();
const { t } = useI18n();
const localePath = useLocalePath();
const data = shallowRef<EpisodeMinutes>();
const retry = ref(0);
const failed = ref(false);
const selected = ref(0);
const clip = ref(0);
const colors = ['#52b788', '#6ea0b5', '#a18cb3'];
const labels = ['i+0', 'i+1', 'i+2+'];
const current = computed(() => data.value?.minutes.find((r) => r.minute === selected.value));
const minutes = computed(() => {
  const rows = new Map(data.value?.minutes.map((row) => [row.minute, row]));
  const count = Math.max(Math.ceil(props.duration / 60000), (data.value?.minutes.at(-1)?.minute ?? 0) + 1);
  return Array.from({ length: count }, (_, i) => rows.get(i));
});
watch(
  [() => props.publicId, () => props.episode, () => props.profileKey, retry],
  async (_, __, cleanup) => {
    const controller = new AbortController();
    cleanup(() => controller.abort());
    data.value = undefined;
    failed.value = false;
    try {
      const url = props.profileKey
        ? '/v1/search/comprehension/media/' + props.publicId + '/insights'
        : '/api/media/insights/' + props.publicId;
      const result = await $fetch<EpisodeMinutes>(url, {
        method: props.profileKey ? 'POST' : 'GET',
        query: { episode: props.episode },
        signal: controller.signal,
        timeout: 30000,
        retry: 0,
      });
      if (controller.signal.aborted) return;
      data.value = result;
      selected.value = result.minutes[0]?.minute ?? 0;
      clip.value = 0;
    } catch {
      if (!controller.signal.aborted) failed.value = true;
    }
  },
  { immediate: true },
);
</script>
<template>
  <div data-testid="minute-chart" class="text-sm text-ink-muted">
    <button v-if="failed" class="nd-btn nd-btn-sm" type="button" @click="retry++">{{ t('episodePrep.retry') }}</button>
    <p v-else-if="!data" role="status">{{ t('common.loading') }}</p>
    <p v-else-if="!current">{{ t('mediaInsights.empty') }}</p>
    <template v-else>
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-semibold text-ink">
          {{ t('mediaInsights.understanding') }} · {{ t('mediaInsights.minutes') }}
        </h2>
        <span class="text-xs">{{ profileKey ? t('coverageChart.mine') : t('mediaInsights.reference') }}</span>
      </div>
      <div class="overflow-x-auto pb-2" dir="ltr">
        <div class="flex h-32 gap-px pb-6" :style="{ minWidth: minutes.length * 28 + 'px' }">
          <button
            v-for="(row, i) in minutes"
            :key="i"
            type="button"
            :disabled="!row"
            :aria-pressed="i === selected"
            :aria-label="
              formatClock(i * 60000) + ' · ' + (row?.counts.map((v, j) => labels[j] + ' ' + v).join(' · ') ?? '—')
            "
            class="relative flex flex-1 flex-col-reverse rounded-sm bg-control-hover focus-visible:outline-offset-[-2px]"
            :class="i === selected ? 'opacity-100 ring-2 ring-inset ring-ink' : 'opacity-75 hover:opacity-100'"
            @click="
              selected = i;
              clip = 0;
            "
          >
            <span
              v-for="(count, j) in row?.counts"
              :key="j"
              :style="{ height: (100 * count) / (row?.clips.length || 1) + '%', background: colors[j] }"
            />
            <span v-if="i === selected" class="absolute inset-x-0 top-full h-0.5 bg-brand" />
            <span v-if="i % 5 === 0" class="absolute start-0 top-full mt-1 text-xs tabular-nums">{{
              formatClock(i * 60000)
            }}</span>
          </button>
        </div>
      </div>
      <div class="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3 tabular-nums">
        <span role="status" class="flex flex-wrap items-center gap-3">
          <strong class="text-ink">{{ formatClock(selected * 60000) }}</strong>
          <span v-for="(count, i) in current.counts" :key="i" class="inline-flex items-center gap-1 text-xs">
            <i class="size-2 rounded-full" :style="{ background: colors[i] }" />{{ labels[i] }} · {{ count }}
          </span>
        </span>
        <div class="flex items-center gap-1">
          <button
            class="nd-btn nd-btn-sm"
            type="button"
            :aria-label="t('coverageChart.previous')"
            :disabled="!clip"
            @click="clip--"
          >
            <UiBaseIcon :path="mdiChevronLeft" size="16" />
          </button>
          <NuxtLink :to="localePath('/sentence/' + current.clips[clip])" class="px-1 text-brand hover:underline"
            >{{ t('mediaInsights.clip') }} {{ clip + 1 }}/{{ current.clips.length }}</NuxtLink
          >
          <button
            class="nd-btn nd-btn-sm"
            type="button"
            :aria-label="t('coverageChart.next')"
            :disabled="clip + 1 >= current.clips.length"
            @click="clip++"
          >
            <UiBaseIcon :path="mdiChevronRight" size="16" />
          </button>
        </div>
      </div>
    </template>
  </div>
</template>
