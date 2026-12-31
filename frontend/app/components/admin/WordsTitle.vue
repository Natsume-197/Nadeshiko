<script setup lang="ts">
import { mdiArrowLeft, mdiCheck, mdiLockOutline, mdiMagnify, mdiPlay } from '@mdi/js';
import { handleApiError } from '~/utils/apiError';
import {
  differenceId,
  findDifferences,
  findSaidWords,
  nameOfVersion,
  type SaidWordChange,
  type SaidWordChoice,
  saidWordId,
  saidWordsApi,
  type SaidWordsOfTitle,
} from '~/utils/saidWords';
import { glossLanguageFor } from '~/utils/wordCard';
import ModelCover from './ModelCover.vue';
import ModelDifferences from './ModelDifferences.vue';
import ModelDoubts from './ModelDoubts.vue';
import ModelProblem from './ModelProblem.vue';
import ModelTitleState from './ModelTitleState.vue';
import AdminUiEmpty from './ui/Empty.vue';
import AdminUiTabs from './ui/Tabs.vue';

/** A title that our model reads: what it changed in its words, what it doubts of them, and what another version reads in another way. */
const props = defineProps<{ media: string }>();

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const { state, titles, isRunning, isConnected, start, patch } = useModelTitles();

const title = computed(() => titles.value.find(({ publicId }) => publicId === props.media) ?? null);
const isWaiting = computed(() => title.value?.state === 'waiting' || title.value?.state === 'reading');

/** As the server last told it. */
const words = shallowRef<SaidWordsOfTitle | null>(null);
const failed = ref(false);
type Tab = 'doubts' | 'changes' | 'compare';
const tab = ref<Tab>('changes');
const query = ref('');

/** What was just decided and the server has not kept yet: it is out of the list from the start. */
const deciding = ref(new Set<string>());
const left = computed(() => ({
  doubts: (words.value?.doubts ?? []).filter((doubt) => !deciding.value.has(saidWordId(doubt))),
  changes: words.value?.changes ?? [],
  compare: (words.value?.comparison?.differences ?? []).filter((one) => !deciding.value.has(differenceId(one))),
}));

async function load() {
  try {
    const found = await saidWordsApi.list(props.media, glossLanguageFor(locale.value));
    if (!words.value && found.changes.length === 0 && found.doubts.length > 0) tab.value = 'doubts';
    words.value = found;
    failed.value = false;
  } catch (error) {
    failed.value = words.value === null;
    handleApiError('admin:said-words-failed', error, { toastKey: false });
  }
}
onMounted(load);
watch(isWaiting, (waits, waited) => {
  if (waited && !waits) void load();
});
watch(words, (found) => {
  if (found) patch([{ publicId: props.media, changes: found.changes.length }]);
});

async function decide(id: string, place: Pick<SaidWordChange, 'sentences'>, to: SaidWordChoice) {
  deciding.value.add(id);
  try {
    words.value = await saidWordsApi.choose(props.media, place, to, glossLanguageFor(locale.value));
  } catch (error) {
    handleApiError('admin:said-word-failed', error);
  } finally {
    deciding.value.delete(id);
  }
}

/** What there is to compare is only shown when there is something. */
const tabs = computed(() =>
  (['changes', 'doubts', 'compare'] as const)
    .filter((value) => value !== 'compare' || tab.value === value || left.value.compare.length > 0)
    .map((value) => ({
      value,
      label: t(`adminWords.${value}`),
      count: words.value ? formatNumber(left.value[value].length) : null,
    })),
);
const doubts = computed(() => findSaidWords(left.value.doubts, query.value.trim()));
const differences = computed(() => findDifferences(left.value.compare, query.value.trim()));
const about = computed(() => {
  const { version, comparison } = words.value ?? {};
  if (tab.value === 'doubts') return t('adminWords.about');
  if (tab.value === 'changes' || !version || !comparison) return null;
  return t('adminWords.compareAbout', { used: nameOfVersion(version), other: nameOfVersion(comparison.other) });
});
const nothing = computed(() => {
  if (title.value?.state !== 'read' && !words.value?.changes.length && !words.value?.doubts.length) return t('adminWords.unreadAbout');
  return t({ doubts: 'adminWords.noDoubts', changes: 'adminWords.noChanges', compare: 'adminWords.noDifferences' }[tab.value]);
});
</script>

<template>
  <div class="space-y-5" data-testid="admin-model-title">
    <NuxtLink :to="localePath('/admin/words')" class="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink" data-testid="model-back">
      <UiBaseIcon :path="mdiArrowLeft" :size="16" w="w-4" h="h-4" />{{ t('adminWords.title') }}
    </NuxtLink>

    <header class="flex min-h-20 items-center gap-4">
      <template v-if="title">
        <ModelCover :title="title" class="h-20 w-14 text-xl" />
        <div class="min-w-0 flex-1">
          <h1 class="text-balance text-2xl font-bold tracking-tight text-ink">{{ title.title }}</h1>
          <p v-if="title.japanese !== title.title" class="mt-0.5 truncate text-sm text-ink-muted" lang="ja">{{ title.japanese }}</p>
        </div>
        <ModelTitleState :title="title" :can-run="isConnected" @run="start([title.publicId])" />
        <button v-if="title.state === 'unread'" type="button" class="nd-btn-accent shrink-0" :disabled="!isConnected" data-testid="model-run" @click="start([title.publicId])">
          <UiBaseIcon :path="isConnected ? mdiPlay : mdiLockOutline" :size="18" w="w-[18px]" h="h-[18px]" />{{ t('adminWords.run') }}
        </button>
      </template>
      <span v-else-if="!state" class="h-20 w-14 animate-pulse rounded bg-surface-lift" />
    </header>

    <ModelProblem v-if="state?.problem && title && title.state !== 'read'" :problem="state.problem" :is-running="isRunning" />

    <AdminUiEmpty v-if="failed" tone="danger" :text="t('adminWords.error')">
      <button type="button" class="nd-btn !h-8 !text-sm" data-testid="model-retry" @click="load">{{ t('adminWords.retry') }}</button>
    </AdminUiEmpty>
    <template v-else>
      <AdminUiTabs v-model="tab" :tabs="tabs" testid-prefix="model-tab" />
      <div v-if="!words" class="nd-admin-table-wrap" role="status" :aria-label="t('study.loading')">
        <div v-for="n in 5" :key="n" class="border-b border-hairline px-5 py-7 last:border-0">
          <span class="block h-3 w-2/5 animate-pulse rounded bg-surface-lift" />
        </div>
      </div>
      <AdminUiEmpty v-else-if="left[tab].length === 0" :icon="mdiCheck" :text="nothing" data-testid="model-nothing" />
      <template v-else>
        <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p v-if="about" class="min-w-0 flex-1 basis-80 text-sm text-ink-muted" data-testid="model-about">{{ about }}</p>
          <div class="relative w-full sm:w-72">
            <UiBaseIcon :path="mdiMagnify" :size="15" w="w-4" h="h-4" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input v-model="query" type="search" class="nd-input !h-8 !pl-8 !text-sm" :placeholder="t('adminWords.words')" :aria-label="t('adminWords.words')" data-testid="model-search" />
          </div>
        </div>
        <div v-if="tab === 'changes'" class="nd-admin-table-wrap">
          <StudyCardsChanged :model-value="words.changes" :media="media" :q="query.trim()" @saved="words = $event" />
        </div>
        <AdminUiEmpty v-else-if="(tab === 'doubts' ? doubts : differences).length === 0" :text="t('study.cards.none.title')" />
        <ModelDoubts v-else-if="tab === 'doubts' && words.version" :doubts="doubts" :version="words.version" @choose="(doubt, to) => decide(saidWordId(doubt), doubt, to)" />
        <ModelDifferences v-else :differences="differences" @choose="(one, to) => decide(differenceId(one), one, to)" />
      </template>
    </template>
  </div>
</template>
