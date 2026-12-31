<script setup lang="ts">
import { mdiRefresh } from '@mdi/js';
import type { ModelReport, ModelTitle, SaidWordChange } from '@brigadasos/nadeshiko-shared/saidWords';
import AdminUiCard from '~/components/admin/ui/Card.vue';
import AdminUiPageHeader from '~/components/admin/ui/PageHeader.vue';
import AdminUiStatStrip from '~/components/admin/ui/StatStrip.vue';
import { saidWordsApi } from '~/utils/saidWords';
import { glossLanguageFor } from '~/utils/wordCard';

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const titles = shallowRef<ModelTitle[]>([]);
const selected = ref('');
const query = ref('');
const word = ref('');
const changes = shallowRef<SaidWordChange[]>([]);
const report = shallowRef<ModelReport | null>(null);
const loading = ref(true);
const failed = ref(false);
const active = computed(() => titles.value.find((item) => item.publicId === selected.value));
const matches = computed(() => titles.value.filter((item) =>
  [item.title, item.japanese].some((text) => text.toLowerCase().includes(query.value.trim().toLowerCase())),
));
const stats = computed(() => [
  { id: 'titles', total: titles.value.length },
  { id: 'corrections', total: titles.value.reduce((sum, item) => sum + item.corrections, 0) },
  { id: 'pending', total: titles.value.filter((item) => item.pending).length },
  { id: 'review', total: titles.value.reduce((sum, item) => sum + item.review, 0) },
].map(({ id, total }) => ({ id, label: t(`adminModels.${id}`), value: formatNumber(total) })));

let turn = 0;
async function select(id: string) {
  const current = ++turn;
  selected.value = id;
  failed.value = false;
  changes.value = [];
  report.value = null;
  word.value = '';
  loading.value = true;
  try {
    const result = await saidWordsApi.list(id, glossLanguageFor(locale.value));
    if (current !== turn) return;
    changes.value = result.changes;
    report.value = result.release ?? null;
  } catch {
    if (current === turn) failed.value = true;
  } finally {
    if (current === turn) loading.value = false;
  }
}

async function load() {
  const current = ++turn;
  loading.value = true;
  failed.value = false;
  try {
    const result = await $fetch<{ titles: ModelTitle[] }>('/v1/admin/said-words/titles');
    if (current !== turn) return;
    titles.value = result.titles;
    const first = active.value ?? titles.value[0];
    if (first) await select(first.publicId);
  } catch {
    if (current === turn) failed.value = true;
  } finally {
    if (current === turn) loading.value = false;
  }
}

function update(rows: SaidWordChange[]) {
  changes.value = rows;
  const corrections = rows.reduce((sum, row) => sum + (row.byHand ? 0 : row.sentences.length), 0);
  titles.value = titles.value.map((title) => title.publicId === selected.value ? { ...title, corrections } : title);
}
onMounted(load);
</script>

<template>
  <div class="space-y-5" data-testid="admin-models">
    <AdminUiPageHeader :title="t('adminModels.title')">
      <template #actions>
        <button class="nd-btn !h-8 !text-sm" type="button" :disabled="loading" @click="load">
          <UiBaseIcon :path="mdiRefresh" :size="15" w="w-4" h="h-4" :class="{ 'animate-spin': loading }" />
          {{ t('adminLayout.reload') }}
        </button>
      </template>
    </AdminUiPageHeader>
    <AdminUiStatStrip :stats="stats" :loading="loading && !titles.length" />
    <p v-if="failed" role="alert" class="text-red-400">{{ t('adminModels.error') }}</p>
    <div class="grid items-start gap-4 lg:grid-cols-[minmax(240px,28%)_minmax(0,1fr)]">
      <AdminUiCard :title="t('adminModels.titles')" flush>
        <div class="p-3">
          <input v-model="query" type="search" :placeholder="t('adminModels.search')" :aria-label="t('adminModels.search')" />
        </div>
        <div class="max-h-64 overflow-auto lg:max-h-[65vh]">
          <p v-if="!loading && !failed && !matches.length" class="p-4 text-sm">{{ t('adminModels.empty') }}</p>
          <button v-for="item in matches" :key="item.publicId" type="button" :aria-pressed="selected === item.publicId"
            class="flex w-full items-center justify-between gap-2 border-t border-hairline px-4 py-3 text-left text-sm hover:bg-surface-hover"
            :class="selected === item.publicId ? 'bg-brand/10 text-brand' : 'text-ink'" @click="select(item.publicId)">
            <span>{{ item.title }}<small class="mt-1 block text-ink-muted">{{ item.version?.toUpperCase() || '—' }}
              <span v-if="item.pending" class="text-amber-500"> → {{ item.pending.toUpperCase() }}</span></small></span>
            <span class="tabular-nums">{{ formatNumber(item.corrections) }}</span>
          </button>
        </div>
      </AdminUiCard>
      <AdminUiCard v-if="active" :title="active.title" flush>
        <div v-if="loading" class="h-24 animate-pulse bg-surface-hover" />
        <div v-else-if="!failed" :key="active.publicId">
          <StudyCardsModelReport v-if="report" :report="report" class="mx-4" />
          <div class="flex flex-wrap items-center justify-between gap-3 border-y border-hairline p-4">
            <h2 class="font-semibold">{{ t('study.cards.changed.title') }} · {{ formatNumber(changes.length) }}</h2>
            <input v-model="word" class="max-w-xs" type="search" :placeholder="t('adminModels.words')" :aria-label="t('adminModels.words')" />
          </div>
          <StudyCardsChanged :model-value="changes" :media="active.publicId" :q="word.trim()" @update:model-value="update" />
        </div>
      </AdminUiCard>
    </div>
  </div>
</template>

<style scoped>
input { width: 100%; padding: 8px 12px; border: 1px solid var(--line); border-radius: 8px; font-size: 14px; background: transparent; }
</style>
