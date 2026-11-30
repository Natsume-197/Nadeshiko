<script setup lang="ts">
import {
  mdiAlertCircleOutline,
  mdiArrowLeft,
  mdiArrowRight,
  mdiBookCheckOutline,
  mdiChartBar,
  mdiCheckCircleOutline,
  mdiCloudUploadOutline,
  mdiConnection,
  mdiDeleteOutline,
  mdiPlaylistCheck,
  mdiRefresh,
  mdiSync,
  mdiTuneVariant,
} from '@mdi/js';
import { useVocabulary } from '~/composables/useVocabulary';

const { t } = useI18n();
const localePath = useLocalePath();
const {
  overview,
  wordSets,
  unmatched,
  loading,
  working,
  ankiProgress,
  hasProfile,
  loadOverview,
  loadWordSets,
  loadUnmatched,
  setBootstrapRank,
  subscribeWordSet,
  markWord,
  importJitenFile,
  importFromAnkiConnect,
  saveAlias,
  activateTrial,
  resetAll,
} = useVocabulary();

type OptionPanel = null | 'anki' | 'sets' | 'frequency' | 'jiten' | 'review';
const activePanel = ref<OptionPanel>(null);

const bootstrapSlider = ref(0);
const banner = ref<{ kind: 'ok' | 'err'; text: string } | null>(null);

// Quick word lookup & mark inside /user/vocabulary
const wordSearchQuery = ref('');
const wordSearchResults = ref<
  Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; state: string }>
>([]);
const wordSearching = ref(false);

async function runWordSearch() {
  const q = wordSearchQuery.value.trim();
  if (!q) {
    wordSearchResults.value = [];
    return;
  }
  wordSearching.value = true;
  try {
    const res = await $fetch<{
      words: Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; state: string }>;
    }>(`/v1/user/vocabulary/search?q=${encodeURIComponent(q)}`);
    wordSearchResults.value = res.words;
  } finally {
    wordSearching.value = false;
  }
}

async function quickMarkSearchedWord(wordId: number, state: 'known' | 'learning' | 'ignored') {
  await markWord(wordId, state, 'vocabulary-search');
  wordSearchResults.value = wordSearchResults.value.map((w) => (w.wordId === wordId ? { ...w, state } : w));
}

// Word Set vocabulary inspector
const inspectedSetId = ref<number | null>(null);
const inspectedWords = ref<Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; jlpt: string | null }>>([]);
const inspectedTotal = ref(0);
const inspectingLoading = ref(false);

async function toggleInspectWordSet(setId: number) {
  if (inspectedSetId.value === setId) {
    inspectedSetId.value = null;
    inspectedWords.value = [];
    return;
  }
  inspectedSetId.value = setId;
  inspectingLoading.value = true;
  try {
    const res = await $fetch<{
      total: number;
      words: Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; jlpt: string | null }>;
    }>(`/v1/user/vocabulary/word-sets/${setId}/words?limit=40&offset=0`);
    inspectedWords.value = res.words;
    inspectedTotal.value = res.total;
  } finally {
    inspectingLoading.value = false;
  }
}

async function loadMoreInspectedWords() {
  if (!inspectedSetId.value || inspectingLoading.value) return;
  inspectingLoading.value = true;
  try {
    const res = await $fetch<{
      total: number;
      words: Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; jlpt: string | null }>;
    }>(`/v1/user/vocabulary/word-sets/${inspectedSetId.value}/words?limit=40&offset=${inspectedWords.value.length}`);
    inspectedWords.value = [...inspectedWords.value, ...res.words];
    inspectedTotal.value = res.total;
  } finally {
    inspectingLoading.value = false;
  }
}

// Guided AnkiConnect state
const ankiServer = ref('http://127.0.0.1:8765');
const ankiStatus = ref<'idle' | 'checking' | 'connected' | 'offline'>('idle');
const ankiDecks = ref<Array<{ name: string; count: number }>>([]);
const ankiModels = ref<string[]>([]);
const ankiFields = ref<string[]>([]);
const selectedDecks = ref<string[]>([]);
const selectedModel = ref('');
const ankiWordField = ref('Expression');
const ankiReadingField = ref('Reading');
const ankiCustomQuery = ref('');
const ankiMatureDays = ref(21);
const ankiExcludeNew = ref(true);
const ankiExcludeSuspended = ref(true);
const ankiDeckCardCount = ref<number | null>(null);
const ankiSampleValues = ref<string[]>([]);

const PREFERRED_WORD_FIELDS = ['Expression', 'Word', 'Vocab', 'VocabKanji', 'TargetWord', 'Front'];
const PREFERRED_READING_FIELDS = ['Reading', 'ExpressionReading', 'VocabFurigana', 'ExpressionFurigana'];

function buildAnkiQuery(): string {
  const parts: string[] = [];
  if (ankiCustomQuery.value.trim()) {
    parts.push(ankiCustomQuery.value.trim());
  } else {
    if (selectedDecks.value.length === 1) parts.push(`deck:"${selectedDecks.value[0]}"`);
    else if (selectedDecks.value.length > 1) parts.push(`(${selectedDecks.value.map((d) => `deck:"${d}"`).join(' OR ')})`);
    if (selectedModel.value) parts.push(`note:"${selectedModel.value}"`);
  }
  if (ankiExcludeNew.value) parts.push('-is:new');
  if (ankiExcludeSuspended.value) parts.push('-is:suspended');
  return parts.join(' ') || 'deck:*';
}

function toggleDeck(name: string) {
  selectedDecks.value = selectedDecks.value.includes(name)
    ? selectedDecks.value.filter((d) => d !== name)
    : [...selectedDecks.value, name];
  void previewSelectedDeck();
}

async function ankiInvoke<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const resp = await fetch(ankiServer.value, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, version: 6, params }),
  });
  const json = (await resp.json()) as { result: T; error: string | null };
  if (json.error) throw new Error(json.error);
  return json.result;
}

async function previewSelectedDeck() {
  if (ankiStatus.value !== 'connected') return;
  try {
    const cardIds = await ankiInvoke<number[]>('findCards', { query: buildAnkiQuery() });
    ankiDeckCardCount.value = cardIds.length;
    if (cardIds.length === 0) {
      ankiSampleValues.value = [];
      return;
    }
    const sample = await ankiInvoke<Array<{ modelName: string; fields: Record<string, { value: string }> }>>(
      'cardsInfo',
      { cards: cardIds.slice(0, 5) },
    );
    const first = sample[0];
    if (first && !selectedModel.value) {
      const fieldNames = Object.keys(first.fields ?? {});
      if (fieldNames.length > 0) {
        ankiFields.value = fieldNames;
        if (!fieldNames.includes(ankiWordField.value)) {
          ankiWordField.value = PREFERRED_WORD_FIELDS.find((f) => fieldNames.includes(f)) ?? fieldNames[0]!;
        }
        if (ankiReadingField.value && !fieldNames.includes(ankiReadingField.value)) {
          ankiReadingField.value = PREFERRED_READING_FIELDS.find((f) => fieldNames.includes(f)) ?? '';
        }
      }
    }
    ankiSampleValues.value = sample
      .map((c) => (c.fields?.[ankiWordField.value]?.value ?? '').replace(/<[^>]+>/g, '').trim())
      .filter(Boolean);
  } catch {
    ankiDeckCardCount.value = null;
    ankiSampleValues.value = [];
  }
}

async function detectAnki() {
  ankiStatus.value = 'checking';
  try {
    const [deckNames, models] = await Promise.all([
      ankiInvoke<string[]>('deckNames'),
      ankiInvoke<string[]>('modelNames'),
    ]);
    const countsByDeck = new Map<string, number>();
    try {
      const stats = await ankiInvoke<Record<string, { name: string; total_in_deck: number }>>('getDeckStats', {
        decks: deckNames,
      });
      for (const s of Object.values(stats ?? {})) countsByDeck.set(s.name, s.total_in_deck ?? 0);
    } catch {
      for (const d of deckNames.slice(0, 20)) {
        const ids = await ankiInvoke<number[]>('findCards', { query: `deck:"${d}"` });
        countsByDeck.set(d, ids.length);
      }
    }
    const sorted = deckNames
      .map((name) => ({ name, count: countsByDeck.get(name) ?? 0 }))
      .filter((d) => d.count > 0)
      .sort((a, b) => b.count - a.count);

    ankiDecks.value = sorted.length > 0 ? sorted : deckNames.map((name) => ({ name, count: 0 }));
    ankiModels.value = models;
    ankiStatus.value = 'connected';
    selectedModel.value = '';
    if (selectedDecks.value.length === 0 && ankiDecks.value.length > 0) {
      selectedDecks.value = [ankiDecks.value[0]!.name];
    }
    await previewSelectedDeck();
  } catch {
    ankiStatus.value = 'offline';
  }
}

async function loadModelFields(modelName: string) {
  if (!modelName) {
    await previewSelectedDeck();
    return;
  }
  try {
    const fields = await ankiInvoke<string[]>('modelFieldNames', { modelName });
    ankiFields.value = fields;
    ankiWordField.value = PREFERRED_WORD_FIELDS.find((f) => fields.includes(f)) ?? fields[0] ?? 'Expression';
    ankiReadingField.value = PREFERRED_READING_FIELDS.find((f) => fields.includes(f)) ?? '';
  } catch {
    ankiFields.value = [];
  }
  await previewSelectedDeck();
}

function openPanel(panel: Exclude<OptionPanel, null>) {
  banner.value = null;
  activePanel.value = panel;
  if (panel === 'anki' && ankiStatus.value === 'idle') {
    void detectAnki();
  }
}

onMounted(async () => {
  const data = await loadOverview(true);
  await Promise.all([loadWordSets(), loadUnmatched()]);
  if (data) {
    bootstrapSlider.value = data.frequencyBootstrapRank ?? 0;
    if (data.ankiConfig) {
      ankiCustomQuery.value = data.ankiConfig.decks_query ?? '';
      ankiWordField.value = data.ankiConfig.word_field ?? 'Expression';
      ankiReadingField.value = data.ankiConfig.reading_field ?? '';
      ankiMatureDays.value = data.ankiConfig.mature_interval_days ?? 21;
    }
  }
});

const totalUnmatched = computed(() =>
  Object.values(overview.value?.unmatchedByReason ?? {}).reduce((sum, n) => sum + n, 0),
);

const RECOMMENDED_BASE_SLUGS = ['expressions', 'jlpt-n5', 'english-loanwords'] as const;
const missingRecommendedSets = computed(() =>
  wordSets.value.filter(
    (ws) => (RECOMMENDED_BASE_SLUGS as readonly string[]).includes(ws.slug) && ws.subscriptionState === null,
  ),
);

async function activateRecommendedBaseSets() {
  banner.value = null;
  for (const ws of missingRecommendedSets.value) {
    await subscribeWordSet(ws.id, 'known');
  }
  banner.value = { kind: 'ok', text: t('vocabulary.recommendedSets.applied') };
}

const LEVEL_PRESETS = [
  { key: 'n5', rank: 800, setSlug: 'jlpt-n5' },
  { key: 'n4', rank: 1500, setSlug: 'jlpt-n4' },
  { key: 'n3', rank: 3500, setSlug: 'jlpt-n3' },
  { key: 'advanced', rank: 6000, setSlug: null },
] as const;

async function applyPreset(preset: (typeof LEVEL_PRESETS)[number]) {
  banner.value = null;
  bootstrapSlider.value = preset.rank;
  await setBootstrapRank(preset.rank);
  if (preset.setSlug) {
    const ws = wordSets.value.find((w) => w.slug === preset.setSlug);
    if (ws && ws.subscriptionState !== 'known') await subscribeWordSet(ws.id, 'known');
  }
  banner.value = { kind: 'ok', text: t('vocabulary.presets.applied', { n: preset.rank.toLocaleString() }) };
}

async function applyCustomSlider() {
  banner.value = null;
  await setBootstrapRank(bootstrapSlider.value > 0 ? bootstrapSlider.value : null);
  banner.value = {
    kind: 'ok',
    text:
      bootstrapSlider.value > 0
        ? t('vocabulary.presets.applied', { n: bootstrapSlider.value.toLocaleString() })
        : t('vocabulary.bootstrap.off'),
  };
}

async function onJitenUpload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  banner.value = null;
  const res = await importJitenFile(file);
  if (res) {
    banner.value = { kind: 'ok', text: t('vocabulary.importSummaryJiten', { matched: res.matched.toLocaleString() }) };
  }
  input.value = '';
}

async function runAnkiImport() {
  banner.value = null;
  const res = await importFromAnkiConnect({
    serverAddress: ankiServer.value,
    decksQuery: buildAnkiQuery(),
    wordField: ankiWordField.value,
    readingField: ankiReadingField.value || undefined,
    matureIntervalDays: ankiMatureDays.value,
  });
  if (res) {
    banner.value =
      res.matched === 0 && res.ambiguous === 0 && res.unmatched === 0
        ? { kind: 'err', text: t('vocabulary.ankiDetect.noCardsFound') }
        : {
            kind: 'ok',
            text: t('vocabulary.importSummaryAnki', {
              matched: res.matched.toLocaleString(),
              ambiguous: res.ambiguous.toLocaleString(),
              unmatched: res.unmatched.toLocaleString(),
            }),
          };
  }
}

async function confirmReset() {
  if (!confirm(t('vocabulary.confirmReset'))) return;
  await resetAll();
  bootstrapSlider.value = 0;
  activePanel.value = null;
  banner.value = null;
}

const optionCards = computed(() => [
  {
    key: 'anki' as const,
    title: 'AnkiConnect',
    desc: t('vocabulary.options.ankiDesc'),
    icon: mdiSync,
  },
  {
    key: 'sets' as const,
    title: t('vocabulary.wordSets.title'),
    desc: t('vocabulary.options.setsDesc'),
    icon: mdiPlaylistCheck,
  },
  {
    key: 'frequency' as const,
    title: t('vocabulary.options.frequencyTitle'),
    desc: t('vocabulary.options.frequencyDesc'),
    icon: mdiChartBar,
  },
  {
    key: 'jiten' as const,
    title: 'Jiten JSON',
    desc: t('vocabulary.options.jitenDesc'),
    icon: mdiCloudUploadOutline,
  },
]);
</script>

<template>
  <div class="flex flex-col gap-5 max-w-4xl">
    <!-- Overview Card (always visible at top, like Jiten) -->
    <section class="rounded-xl border border-hairline bg-surface-elevated p-5">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 class="text-lg font-semibold text-ink flex items-center gap-2">
            <UiBaseIcon :path="mdiBookCheckOutline" size="22" class="text-brand" />
            {{ t('vocabulary.title') }}
          </h1>
          <p class="mt-1 text-sm text-ink-muted">{{ t('vocabulary.subtitle') }}</p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="overview?.access.trialAvailable"
            type="button"
            :disabled="working"
            class="rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            @click="activateTrial()"
          >
            {{ t('vocabulary.startTrial') }}
          </button>
          <NuxtLink
            v-if="hasProfile"
            :to="localePath('/search')"
            class="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-button-primary-main px-3 py-2 text-xs font-semibold text-ink hover:bg-surface-hover"
          >
            {{ t('vocabulary.openSearch') }}
            <UiBaseIcon :path="mdiArrowRight" size="14" />
          </NuxtLink>
        </div>
      </div>

      <div v-if="overview" class="mt-4 grid grid-cols-3 gap-2.5">
        <div class="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-2.5">
          <p class="text-[11px] font-medium uppercase tracking-wide text-emerald-300/80">{{ t('vocabulary.counts.known') }}</p>
          <p class="mt-0.5 text-xl font-bold text-ink tabular-nums">{{ overview.counts.known.toLocaleString() }}</p>
        </div>
        <div class="rounded-lg border border-sky-500/20 bg-sky-500/5 px-3.5 py-2.5">
          <p class="text-[11px] font-medium uppercase tracking-wide text-sky-300/80">{{ t('vocabulary.counts.learning') }}</p>
          <p class="mt-0.5 text-xl font-bold text-ink tabular-nums">{{ overview.counts.learning.toLocaleString() }}</p>
        </div>
        <div class="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3.5 py-2.5">
          <p class="text-[11px] font-medium uppercase tracking-wide text-amber-300/80">{{ t('vocabulary.counts.ignored') }}</p>
          <p class="mt-0.5 text-xl font-bold text-ink tabular-nums">{{ overview.counts.ignored.toLocaleString() }}</p>
        </div>
      </div>

      <!-- Source breakdown strip -->
      <div v-if="overview && hasProfile" class="mt-3 flex flex-wrap gap-2 text-xs text-ink-muted">
        <span
          v-for="src in overview.sources"
          :key="src.source"
          class="rounded-md border border-hairline bg-surface px-2.5 py-1 capitalize"
        >
          {{ src.source }}: <strong class="text-ink">{{ src.count.toLocaleString() }}</strong>
        </span>
        <span v-if="overview.counts.activeWordSets > 0" class="rounded-md border border-hairline bg-surface px-2.5 py-1">
          {{ t('vocabulary.wordSets.title') }}: <strong class="text-ink">{{ overview.counts.activeWordSets }}</strong>
        </span>
        <span v-if="overview.frequencyBootstrapRank" class="rounded-md border border-hairline bg-surface px-2.5 py-1">
          {{ t('vocabulary.bootstrap.topN', { n: overview.frequencyBootstrapRank.toLocaleString() }) }}
        </span>
        <span v-if="overview.counts.manualMarks > 0" class="rounded-md border border-hairline bg-surface px-2.5 py-1">
          {{ t('vocabulary.options.manualMarks', { n: overview.counts.manualMarks.toLocaleString() }) }}
        </span>
      </div>

      <!-- Quick word check / mark bar -->
      <form class="mt-4 flex gap-2" @submit.prevent="runWordSearch()">
        <input
          v-model="wordSearchQuery"
          type="search"
          :placeholder="t('vocabulary.wordSearch.placeholder')"
          class="flex-1 rounded-lg border border-hairline bg-surface px-3 py-1.5 text-sm text-ink placeholder:text-ink-muted"
        />
        <button
          type="submit"
          :disabled="wordSearching"
          class="rounded-lg border border-hairline bg-button-primary-main px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-hover"
        >
          {{ t('vocabulary.wordSearch.button') }}
        </button>
      </form>

      <div v-if="wordSearchResults.length > 0" class="mt-2.5 rounded-lg border border-hairline bg-surface divide-y divide-hairline/60 text-xs">
        <div v-for="w in wordSearchResults" :key="w.wordId" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <div class="min-w-0">
            <span class="font-semibold text-sm text-ink" lang="ja">{{ w.headword }}</span>
            <span v-if="w.reading && w.reading !== w.headword" class="ms-1.5 text-ink-muted" lang="ja">{{ w.reading }}</span>
            <span v-if="w.gloss" class="ms-2 text-ink-muted">{{ w.gloss }}</span>
          </div>
          <div class="flex items-center gap-1">
            <button
              v-for="st in (['known', 'learning', 'ignored'] as const)"
              :key="st"
              type="button"
              class="rounded border px-2 py-0.5 text-[11px] font-semibold"
              :class="
                w.state === st
                  ? st === 'known'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : st === 'learning'
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                      : 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-hairline text-ink-muted hover:text-ink'
              "
              @click="quickMarkSearchedWord(w.wordId, st)"
            >
              {{ t(`vocabulary.counts.${st}`) }}
            </button>
          </div>
        </div>
      </div>

      <p
        v-if="banner"
        class="mt-4 flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm"
        :class="
          banner.kind === 'ok'
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
            : 'border-red-500/35 bg-red-500/10 text-red-200'
        "
      >
        <UiBaseIcon :path="banner.kind === 'ok' ? mdiCheckCircleOutline : mdiAlertCircleOutline" size="16" class="shrink-0" />
        <span>{{ banner.text }}</span>
      </p>
    </section>

    <!-- HOME VIEW: Visual Option Grid (like Jiten) -->
    <template v-if="activePanel === null">
      <!-- 1-click recommended base sets banner for Anki/imported users -->
      <section
        v-if="hasProfile && missingRecommendedSets.length > 0"
        class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-5 py-3.5"
      >
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold text-ink">{{ t('vocabulary.recommendedSets.title') }}</p>
          <p class="mt-0.5 text-xs text-ink-muted">{{ t('vocabulary.recommendedSets.desc') }}</p>
        </div>
        <button
          type="button"
          :disabled="working"
          class="shrink-0 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          @click="activateRecommendedBaseSets()"
        >
          {{ t('vocabulary.recommendedSets.button') }}
        </button>
      </section>

      <section class="grid gap-3 sm:grid-cols-2">
        <button
          v-for="card in optionCards"
          :key="card.key"
          type="button"
          class="group flex items-start gap-3.5 rounded-xl border border-hairline bg-surface-elevated p-5 text-left transition-all hover:border-brand/50 hover:bg-surface-hover"
          @click="openPanel(card.key)"
        >
          <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
            <UiBaseIcon :path="card.icon" size="22" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-semibold text-ink">{{ card.title }}</span>
              <UiBaseIcon :path="mdiArrowRight" size="16" class="text-ink-muted transition-transform group-hover:translate-x-0.5" />
            </div>
            <p class="mt-1 text-xs leading-relaxed text-ink-muted">{{ card.desc }}</p>
          </div>
        </button>
      </section>

      <!-- Review banner if any unmatched -->
      <button
        v-if="totalUnmatched > 0"
        type="button"
        class="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/5 px-5 py-3.5 text-left hover:bg-amber-500/10"
        @click="openPanel('review')"
      >
        <div class="flex items-center gap-3">
          <UiBaseIcon :path="mdiTuneVariant" size="18" class="text-amber-300 shrink-0" />
          <span class="text-sm font-medium text-ink">
            {{ t('vocabulary.review.title') }} ({{ totalUnmatched.toLocaleString() }})
          </span>
        </div>
        <UiBaseIcon :path="mdiArrowRight" size="16" class="text-amber-300" />
      </button>

      <!-- Danger Zone -->
      <section v-if="hasProfile" class="rounded-xl border border-red-500/20 bg-surface-elevated px-5 py-4 flex items-center justify-between gap-4">
        <div>
          <h3 class="text-sm font-semibold text-ink">{{ t('vocabulary.reset.title') }}</h3>
          <p class="mt-0.5 text-xs text-ink-muted">{{ t('vocabulary.reset.desc') }}</p>
        </div>
        <button
          type="button"
          :disabled="working"
          class="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 px-3.5 py-2 text-xs font-semibold text-red-400 hover:bg-red-500/10 disabled:opacity-50"
          @click="confirmReset()"
        >
          <UiBaseIcon :path="mdiDeleteOutline" size="16" />
          {{ t('vocabulary.reset.button') }}
        </button>
      </section>
    </template>

    <!-- FOCUSED PANEL VIEW (Back button + full-width single flow) -->
    <section v-else class="rounded-xl border border-hairline bg-surface-elevated p-5 flex flex-col gap-5">
      <button
        type="button"
        class="inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-ink"
        @click="activePanel = null"
      >
        <UiBaseIcon :path="mdiArrowLeft" size="16" />
        {{ t('vocabulary.options.back') }}
      </button>

      <!-- PANEL: AnkiConnect -->
      <div v-if="activePanel === 'anki'" class="flex flex-col gap-4">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-base font-semibold text-ink">AnkiConnect</h2>
            <p class="mt-0.5 text-xs text-ink-muted">{{ t('vocabulary.imports.readOnly') }}</p>
          </div>
          <div class="flex items-center gap-2">
            <span
              class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              :class="
                ankiStatus === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : ankiStatus === 'offline'
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-white/5 text-ink-muted'
              "
            >
              {{
                ankiStatus === 'connected'
                  ? t('vocabulary.ankiDetect.connected')
                  : ankiStatus === 'offline'
                    ? t('vocabulary.ankiDetect.offline')
                    : t('vocabulary.ankiDetect.checking')
              }}
            </span>
            <button
              type="button"
              class="rounded-lg border border-hairline px-2.5 py-1 text-xs font-medium text-ink-muted hover:text-ink"
              @click="detectAnki()"
            >
              <UiBaseIcon :path="mdiConnection" size="14" class="inline me-1" />
              {{ t('vocabulary.ankiDetect.redetect') }}
            </button>
          </div>
        </div>

        <p v-if="ankiStatus === 'offline'" class="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          {{ t('vocabulary.ankiDetect.offlineTip') }}
        </p>

        <template v-if="ankiStatus === 'connected'">
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between text-xs font-medium text-ink-muted">
              <span>{{ t('vocabulary.ankiDetect.pickDeck') }}</span>
              <button
                type="button"
                class="text-brand hover:underline"
                @click="selectedDecks = selectedDecks.length === ankiDecks.length ? [] : ankiDecks.map((d) => d.name); previewSelectedDeck()"
              >
                {{ selectedDecks.length === ankiDecks.length ? t('vocabulary.wordSets.off') : t('vocabulary.ankiDetect.allDecks') }}
              </button>
            </div>
            <div class="max-h-52 overflow-y-auto rounded-lg border border-hairline bg-surface divide-y divide-hairline/60">
              <label
                v-for="d in ankiDecks"
                :key="d.name"
                class="flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-sm hover:bg-surface-hover"
              >
                <span class="flex items-center gap-2.5 min-w-0">
                  <input type="checkbox" :checked="selectedDecks.includes(d.name)" class="accent-brand shrink-0" @change="toggleDeck(d.name)" />
                  <span class="truncate text-ink">{{ d.name }}</span>
                </span>
                <span class="shrink-0 text-xs text-ink-muted tabular-nums">{{ d.count.toLocaleString() }}</span>
              </label>
            </div>
          </div>

          <div class="flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink">
            <label class="inline-flex cursor-pointer items-center gap-2">
              <input v-model="ankiExcludeNew" type="checkbox" class="accent-brand" @change="previewSelectedDeck()" />
              <span>{{ t('vocabulary.ankiDetect.excludeNew') }}</span>
            </label>
            <label class="inline-flex cursor-pointer items-center gap-2">
              <input v-model="ankiExcludeSuspended" type="checkbox" class="accent-brand" @change="previewSelectedDeck()" />
              <span>{{ t('vocabulary.ankiDetect.excludeSuspended') }}</span>
            </label>
          </div>

          <div v-if="ankiDeckCardCount !== null" class="rounded-lg border border-hairline bg-surface px-4 py-3 text-xs text-ink-muted">
            <span class="font-semibold text-ink">{{ ankiDeckCardCount.toLocaleString() }}</span>
            {{ t('vocabulary.ankiDetect.cardsFound') }}
            <span v-if="ankiSampleValues.length" class="block mt-1.5 text-sm text-ink truncate">
              {{ ankiSampleValues.join(' · ') }}
            </span>
          </div>

          <details class="text-xs text-ink-muted">
            <summary class="cursor-pointer font-medium hover:text-ink">{{ t('vocabulary.ankiDetect.advanced') }}</summary>
            <div class="mt-3 grid gap-3 sm:grid-cols-2 rounded-lg border border-hairline bg-surface p-3.5">
              <label class="flex flex-col gap-1">
                {{ t('vocabulary.ankiDetect.pickModel') }}
                <select v-model="selectedModel" class="rounded border border-hairline bg-surface-elevated px-2.5 py-1.5 text-sm text-ink" @change="loadModelFields(selectedModel)">
                  <option value="">{{ t('vocabulary.ankiDetect.anyModel') }}</option>
                  <option v-for="m in ankiModels" :key="m" :value="m">{{ m }}</option>
                </select>
              </label>
              <label class="flex flex-col gap-1">
                {{ t('vocabulary.imports.matureDays') }}
                <input v-model.number="ankiMatureDays" type="number" min="1" max="365" class="rounded border border-hairline bg-surface-elevated px-2.5 py-1.5 text-sm text-ink" />
              </label>
              <label class="flex flex-col gap-1">
                {{ t('vocabulary.imports.wordField') }}
                <select v-if="ankiFields.length" v-model="ankiWordField" class="rounded border border-hairline bg-surface-elevated px-2.5 py-1.5 text-sm text-ink" @change="previewSelectedDeck()">
                  <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                </select>
                <input v-else v-model="ankiWordField" type="text" class="rounded border border-hairline bg-surface-elevated px-2.5 py-1.5 text-sm text-ink" />
              </label>
              <label class="flex flex-col gap-1">
                {{ t('vocabulary.imports.readingField') }}
                <select v-if="ankiFields.length" v-model="ankiReadingField" class="rounded border border-hairline bg-surface-elevated px-2.5 py-1.5 text-sm text-ink">
                  <option value="">—</option>
                  <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                </select>
                <input v-else v-model="ankiReadingField" type="text" class="rounded border border-hairline bg-surface-elevated px-2.5 py-1.5 text-sm text-ink" />
              </label>
              <label class="sm:col-span-2 flex flex-col gap-1">
                {{ t('vocabulary.imports.decksQuery') }}
                <input v-model="ankiCustomQuery" type="text" placeholder="deck:Mining" class="rounded border border-hairline bg-surface-elevated px-2.5 py-1.5 text-sm text-ink" />
              </label>
            </div>
          </details>
        </template>

        <div v-if="ankiProgress" class="flex flex-col gap-1.5">
          <div class="flex justify-between text-xs text-brand font-medium">
            <span>{{ ankiProgress.phase }}</span>
            <span>{{ ankiProgress.done.toLocaleString() }} / {{ ankiProgress.total.toLocaleString() }}</span>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              class="h-full bg-brand transition-all"
              :style="{ width: `${ankiProgress.total > 0 ? Math.round((ankiProgress.done / ankiProgress.total) * 100) : 15}%` }"
            />
          </div>
        </div>

        <button
          type="button"
          :disabled="working || ankiStatus !== 'connected'"
          class="inline-flex w-fit items-center gap-2 rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          @click="runAnkiImport()"
        >
          <UiBaseIcon :path="mdiRefresh" size="16" />
          {{ t('vocabulary.imports.syncAnki') }}
        </button>
      </div>

      <!-- PANEL: Word Sets -->
      <div v-else-if="activePanel === 'sets'" class="flex flex-col gap-4">
        <div>
          <h2 class="text-base font-semibold text-ink">{{ t('vocabulary.wordSets.title') }}</h2>
          <p class="mt-1 text-sm text-ink-muted">{{ t('vocabulary.wordSets.desc') }}</p>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <div
            v-for="ws in wordSets"
            :key="ws.id"
            class="flex flex-col justify-between gap-3 rounded-xl border p-4 transition-colors"
            :class="
              ws.subscriptionState === 'known'
                ? 'border-emerald-500/40 bg-emerald-500/5'
                : ws.subscriptionState === 'ignored'
                  ? 'border-amber-500/40 bg-amber-500/5'
                  : 'border-hairline bg-surface'
            "
          >
            <div>
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-sm text-ink">{{ ws.name }}</span>
                <span class="rounded-md bg-white/5 px-2 py-0.5 text-xs text-ink-muted tabular-nums">
                  {{ ws.wordCount.toLocaleString() }}
                </span>
              </div>
              <p v-if="ws.description" class="mt-1 text-xs leading-relaxed text-ink-muted">{{ ws.description }}</p>
            </div>

            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="opt in ([null, 'known', 'ignored'] as const)"
                :key="String(opt)"
                type="button"
                :disabled="working"
                class="rounded-lg border py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
                :class="
                  ws.subscriptionState === opt
                    ? opt === 'known'
                      ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                      : opt === 'ignored'
                        ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                        : 'border-hairline bg-white/10 text-ink'
                    : 'border-hairline/70 text-ink-muted hover:text-ink hover:bg-white/5'
                "
                @click="subscribeWordSet(ws.id, opt)"
              >
                {{ opt === null ? t('vocabulary.wordSets.off') : opt === 'known' ? t('vocabulary.counts.known') : t('vocabulary.counts.ignored') }}
              </button>
            </div>

            <button
              type="button"
              class="w-fit text-xs font-medium text-ink-muted hover:text-ink underline"
              @click="toggleInspectWordSet(ws.id)"
            >
              {{ inspectedSetId === ws.id ? t('vocabulary.wordSets.hideWords') : t('vocabulary.wordSets.viewWords') }}
            </button>

            <div
              v-if="inspectedSetId === ws.id"
              class="mt-1 max-h-56 overflow-y-auto rounded-lg border border-hairline bg-surface-elevated p-2.5 text-xs"
            >
              <p v-if="inspectingLoading && inspectedWords.length === 0" class="text-ink-muted py-2 text-center">…</p>
              <div v-else class="flex flex-col divide-y divide-hairline/50">
                <div v-for="w in inspectedWords" :key="w.wordId" class="flex items-baseline justify-between gap-2 py-1.5">
                  <div class="min-w-0">
                    <span class="font-semibold text-ink" lang="ja">{{ w.headword }}</span>
                    <span v-if="w.reading && w.reading !== w.headword" class="ms-1.5 text-ink-muted" lang="ja">{{ w.reading }}</span>
                    <span v-if="w.gloss" class="ms-2 text-ink-muted">{{ w.gloss }}</span>
                  </div>
                  <span v-if="w.rank" class="shrink-0 text-[10px] text-ink-muted/70 tabular-nums">#{{ w.rank.toLocaleString() }}</span>
                </div>
              </div>
              <button
                v-if="inspectedWords.length < inspectedTotal"
                type="button"
                :disabled="inspectingLoading"
                class="mt-2 w-full rounded border border-hairline py-1 text-center font-medium text-ink-muted hover:text-ink"
                @click="loadMoreInspectedWords()"
              >
                {{ t('vocabulary.wordSets.loadMore', { shown: inspectedWords.length, total: inspectedTotal.toLocaleString() }) }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- PANEL: Frequency & Quick Level -->
      <div v-else-if="activePanel === 'frequency'" class="flex flex-col gap-5">
        <div>
          <h2 class="text-base font-semibold text-ink">{{ t('vocabulary.presets.title') }}</h2>
          <p class="mt-1 text-sm text-ink-muted">{{ t('vocabulary.presets.desc') }}</p>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <button
            v-for="preset in LEVEL_PRESETS"
            :key="preset.key"
            type="button"
            :disabled="working || loading"
            class="flex flex-col items-start rounded-xl border p-4 text-left transition-all hover:border-brand/60 hover:bg-surface-hover disabled:opacity-50"
            :class="overview?.frequencyBootstrapRank === preset.rank ? 'border-brand bg-brand/10' : 'border-hairline bg-surface'"
            @click="applyPreset(preset)"
          >
            <div class="flex w-full items-center justify-between">
              <span class="font-semibold text-sm text-ink">{{ t(`vocabulary.presets.${preset.key}.title`) }}</span>
              <span class="rounded-md bg-white/5 px-2 py-0.5 text-xs font-medium text-ink-muted">~{{ preset.rank.toLocaleString() }}</span>
            </div>
            <p class="mt-1 text-xs text-ink-muted">{{ t(`vocabulary.presets.${preset.key}.desc`) }}</p>
          </button>
        </div>

        <div class="rounded-xl border border-hairline bg-surface p-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <input v-model.number="bootstrapSlider" type="range" min="0" max="10000" step="500" class="flex-1 accent-brand" />
          <span class="min-w-28 text-sm font-medium text-ink tabular-nums">
            {{ bootstrapSlider > 0 ? t('vocabulary.bootstrap.topN', { n: bootstrapSlider.toLocaleString() }) : t('vocabulary.bootstrap.off') }}
          </span>
          <button
            type="button"
            :disabled="working"
            class="rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            @click="applyCustomSlider()"
          >
            {{ t('vocabulary.bootstrap.apply') }}
          </button>
        </div>
      </div>

      <!-- PANEL: Jiten JSON -->
      <div v-else-if="activePanel === 'jiten'" class="flex flex-col gap-4">
        <div>
          <h2 class="text-base font-semibold text-ink">Jiten JSON</h2>
          <p class="mt-1 text-sm text-ink-muted">{{ t('vocabulary.imports.jitenDesc') }}</p>
        </div>
        <label class="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-hairline bg-surface p-10 text-center transition-colors hover:border-brand/60 hover:bg-surface-hover">
          <UiBaseIcon :path="mdiCloudUploadOutline" size="32" class="text-brand" />
          <span class="text-sm font-semibold text-ink">{{ t('vocabulary.imports.uploadJiten') }}</span>
          <span class="text-xs text-ink-muted">.json</span>
          <input type="file" accept=".json,application/json" class="hidden" :disabled="working" @change="onJitenUpload" />
        </label>
      </div>

      <!-- PANEL: Review -->
      <div v-else-if="activePanel === 'review'" class="flex flex-col gap-4">
        <h2 class="text-base font-semibold text-ink">
          {{ t('vocabulary.review.title') }} ({{ totalUnmatched.toLocaleString() }})
        </h2>
        <p v-if="totalUnmatched === 0" class="text-sm text-ink-muted">{{ t('vocabulary.review.empty') }}</p>
        <div v-else class="flex flex-col gap-2">
          <div
            v-for="item in unmatched.slice(0, 30)"
            :key="item.id"
            class="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-surface px-3.5 py-2.5 text-sm"
          >
            <div class="min-w-0">
              <span class="font-medium text-ink">{{ item.raw }}</span>
              <span class="ms-2 rounded bg-white/5 px-1.5 py-0.5 text-[11px] text-ink-muted">{{ item.reason }}</span>
            </div>
            <button
              type="button"
              class="shrink-0 rounded-md border border-hairline px-2.5 py-1 text-xs font-medium text-ink-muted hover:text-ink hover:bg-surface-hover"
              @click="saveAlias(item.raw, null)"
            >
              {{ t('vocabulary.review.notAWord') }}
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
