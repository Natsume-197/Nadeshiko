<script setup lang="ts">
import {
  mdiAlertCircleOutline,
  mdiArrowLeft,
  mdiArrowRight,
  mdiChartBar,
  mdiCheckCircleOutline,
  mdiChevronRight,
  mdiCloudUploadOutline,
  mdiConnection,
  mdiDeleteOutline,
  mdiPlaylistCheck,
  mdiRefresh,
  mdiSync,
  mdiTuneVariant,
} from '@mdi/js';
import { useVocabulary } from '~/composables/useVocabulary';
import { VOCABULARY_HIDDEN } from '~/utils/vocabularyVisibility';

definePageMeta({
  middleware: defineNuxtRouteMiddleware(() => {
    if (VOCABULARY_HIDDEN) return navigateTo(useLocalePath()('/user/settings'), { replace: true });
  }),
});

const { t } = useI18n();
const { formatNumber } = useFormat();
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
  banner.value = { kind: 'ok', text: t('vocabulary.presets.applied', { n: formatNumber(preset.rank) }) };
}

async function applyCustomSlider() {
  banner.value = null;
  await setBootstrapRank(bootstrapSlider.value > 0 ? bootstrapSlider.value : null);
  banner.value = {
    kind: 'ok',
    text:
      bootstrapSlider.value > 0
        ? t('vocabulary.presets.applied', { n: formatNumber(bootstrapSlider.value) })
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
    banner.value = { kind: 'ok', text: t('vocabulary.importSummaryJiten', { matched: formatNumber(res.matched) }) };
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
              matched: formatNumber(res.matched),
              ambiguous: formatNumber(res.ambiguous),
              unmatched: formatNumber(res.unmatched),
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

const optionCards = computed(() => {
  const ankiCount = overview.value?.sources.find((s) => s.source === 'anki')?.count ?? 0;
  const activeSets = overview.value?.counts.activeWordSets ?? 0;
  const freqRank = overview.value?.frequencyBootstrapRank ?? 0;
  const jitenCount = overview.value?.sources.find((s) => s.source === 'jiten')?.count ?? 0;

  return [
    {
      key: 'anki' as const,
      title: 'AnkiConnect',
      meta: ankiCount > 0 ? formatNumber(ankiCount) : '',
      icon: mdiSync,
    },
    {
      key: 'sets' as const,
      title: t('vocabulary.wordSets.title'),
      meta: activeSets > 0 ? String(activeSets) : '',
      icon: mdiPlaylistCheck,
    },
    {
      key: 'frequency' as const,
      title: t('vocabulary.options.frequencyTitle'),
      meta: freqRank > 0 ? `~${formatNumber(freqRank)}` : '',
      icon: mdiChartBar,
    },
    {
      key: 'jiten' as const,
      title: 'Jiten JSON',
      meta: jitenCount > 0 ? formatNumber(jitenCount) : '',
      icon: mdiCloudUploadOutline,
    },
  ];
});
</script>

<template>
  <div>
    <!-- Overview -->
    <section class="nd-settings-section">
      <div class="nd-settings-group">
        <!-- Counts + primary actions -->
        <div class="nd-settings-item">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div v-if="overview" class="flex flex-wrap items-center gap-6">
              <div>
                <p class="text-xs text-ink-muted">{{ t('vocabulary.counts.known') }}</p>
                <p class="text-xl font-semibold text-ink tabular-nums">
                  {{ formatNumber(overview.counts.known) }}
                </p>
              </div>
              <div class="h-7 w-px bg-line-subtle" />
              <div>
                <p class="text-xs text-ink-muted">{{ t('vocabulary.counts.learning') }}</p>
                <p class="text-xl font-semibold text-ink tabular-nums">
                  {{ formatNumber(overview.counts.learning) }}
                </p>
              </div>
              <div class="h-7 w-px bg-line-subtle" />
              <div>
                <p class="text-xs text-ink-muted">{{ t('vocabulary.counts.ignored') }}</p>
                <p class="text-xl font-semibold text-ink tabular-nums">
                  {{ formatNumber(overview.counts.ignored) }}
                </p>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <button
                v-if="overview?.access.trialAvailable"
                type="button"
                :disabled="working"
                class="nd-btn-accent"
                @click="activateTrial()"
              >
                {{ t('vocabulary.startTrial') }}
              </button>
              <NuxtLink v-if="hasProfile" :to="localePath('/search')" class="nd-btn">
                {{ t('vocabulary.openSearch') }}
                <UiBaseIcon :path="mdiArrowRight" size="15" />
              </NuxtLink>
            </div>
          </div>
        </div>

        <!-- Quick word check / mark bar -->
        <div class="nd-settings-item">
          <form class="flex gap-2" @submit.prevent="runWordSearch()">
            <input
              v-model="wordSearchQuery"
              type="search"
              :placeholder="t('vocabulary.wordSearch.placeholder')"
              class="nd-input flex-1"
            />
            <button type="submit" :disabled="wordSearching" class="nd-btn shrink-0">
              {{ t('vocabulary.wordSearch.button') }}
            </button>
          </form>

          <div
            v-if="wordSearchResults.length > 0"
            class="mt-3 rounded-lg border border-line-subtle bg-background divide-y divide-line-subtle text-xs"
          >
            <div
              v-for="w in wordSearchResults"
              :key="w.wordId"
              class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2"
            >
              <div class="min-w-0">
                <span class="font-medium text-sm text-ink" lang="ja">{{ w.headword }}</span>
                <span v-if="w.reading && w.reading !== w.headword" class="ms-1.5 text-ink-muted" lang="ja">
                  {{ w.reading }}
                </span>
                <span v-if="w.gloss" class="ms-2 text-ink-muted">{{ w.gloss }}</span>
              </div>
              <fieldset class="inline-flex shrink-0 rounded-lg border border-hairline bg-background p-0.5">
                <button
                  v-for="st in (['known', 'learning', 'ignored'] as const)"
                  :key="st"
                  type="button"
                  class="rounded-md px-2.5 py-1 text-xs transition-colors"
                  :class="
                    w.state === st
                      ? 'bg-lift-strong text-ink font-medium shadow-sm'
                      : 'text-ink-muted hover:text-ink'
                  "
                  @click="quickMarkSearchedWord(w.wordId, st)"
                >
                  {{ t(`vocabulary.counts.${st}`) }}
                </button>
              </fieldset>
            </div>
          </div>
        </div>

        <!-- Status banner -->
        <div v-if="banner" class="nd-settings-item">
          <p
            class="flex items-center gap-2 text-sm"
            :class="banner.kind === 'ok' ? 'text-emerald-400' : 'text-red-400'"
          >
            <UiBaseIcon
              :path="banner.kind === 'ok' ? mdiCheckCircleOutline : mdiAlertCircleOutline"
              size="16"
              class="shrink-0"
            />
            <span>{{ banner.text }}</span>
          </p>
        </div>
      </div>
    </section>

    <!-- HOME VIEW -->
    <template v-if="activePanel === null">
      <!-- Sources & Word Sets -->
      <section class="nd-settings-section">
        <div class="nd-settings-group">
          <button
            v-for="card in optionCards"
            :key="card.key"
            type="button"
            class="nd-settings-item w-full text-left transition-colors hover:bg-lift cursor-pointer"
            @click="openPanel(card.key)"
          >
            <div class="flex items-center justify-between gap-4">
              <div class="flex items-center gap-3 min-w-0 flex-1">
                <UiBaseIcon :path="card.icon" size="18" class="shrink-0 text-ink-muted" />
                <span class="nd-settings-row-title truncate">{{ card.title }}</span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <span v-if="card.meta" class="text-xs text-ink-muted tabular-nums">{{ card.meta }}</span>
                <UiBaseIcon :path="mdiChevronRight" size="18" class="text-ink-faint" />
              </div>
            </div>
          </button>

          <button
            v-if="totalUnmatched > 0"
            type="button"
            class="nd-settings-item w-full text-left transition-colors hover:bg-lift cursor-pointer"
            @click="openPanel('review')"
          >
            <div class="flex items-center justify-between gap-4">
              <div class="flex items-center gap-3 min-w-0 flex-1">
                <UiBaseIcon :path="mdiTuneVariant" size="18" class="shrink-0 text-ink-muted" />
                <span class="nd-settings-row-title truncate">{{ t('vocabulary.review.title') }}</span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <span class="text-xs text-ink-muted tabular-nums">{{ formatNumber(totalUnmatched) }}</span>
                <UiBaseIcon :path="mdiChevronRight" size="18" class="text-ink-faint" />
              </div>
            </div>
          </button>
        </div>
      </section>

      <!-- Danger Zone -->
      <section v-if="hasProfile" class="nd-settings-section">
        <div class="nd-settings-group">
          <div class="nd-settings-item">
            <div class="nd-settings-row">
              <p class="nd-settings-row-title">{{ t('vocabulary.reset.title') }}</p>
              <button
                type="button"
                :disabled="working"
                class="nd-btn-danger shrink-0"
                @click="confirmReset()"
              >
                <UiBaseIcon :path="mdiDeleteOutline" size="16" />
                {{ t('vocabulary.reset.button') }}
              </button>
            </div>
          </div>
        </div>
      </section>
    </template>

    <!-- FOCUSED PANEL VIEW -->
    <section v-else class="nd-settings-section">
      <div class="mb-3">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink transition-colors"
          @click="activePanel = null"
        >
          <UiBaseIcon :path="mdiArrowLeft" size="15" />
          {{ t('vocabulary.options.back') }}
        </button>
      </div>

      <!-- PANEL: AnkiConnect -->
      <div v-if="activePanel === 'anki'" class="nd-settings-group">
        <div class="nd-settings-item">
          <div class="nd-settings-row">
            <div class="min-w-0 flex-1">
              <p class="nd-settings-row-title">AnkiConnect</p>
              <p class="nd-settings-row-desc">{{ t('vocabulary.imports.readOnly') }}</p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span
                class="rounded-full border border-line-subtle bg-background px-2.5 py-0.5 text-xs font-medium"
                :class="
                  ankiStatus === 'connected'
                    ? 'text-emerald-400'
                    : ankiStatus === 'offline'
                      ? 'text-amber-400'
                      : 'text-ink-muted'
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
              <button type="button" class="nd-btn" @click="detectAnki()">
                <UiBaseIcon :path="mdiConnection" size="15" />
                {{ t('vocabulary.ankiDetect.redetect') }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="ankiStatus === 'offline'" class="nd-settings-item">
          <p class="text-sm text-ink-muted">{{ t('vocabulary.ankiDetect.offlineTip') }}</p>
        </div>

        <template v-if="ankiStatus === 'connected'">
          <div class="nd-settings-item">
            <div class="flex items-center justify-between gap-2 mb-2">
              <p class="nd-settings-row-title">{{ t('vocabulary.ankiDetect.pickDeck') }}</p>
              <button
                type="button"
                class="text-xs font-medium text-brand hover:underline"
                @click="
                  selectedDecks =
                    selectedDecks.length === ankiDecks.length ? [] : ankiDecks.map((d) => d.name);
                  previewSelectedDeck();
                "
              >
                {{
                  selectedDecks.length === ankiDecks.length
                    ? t('vocabulary.wordSets.off')
                    : t('vocabulary.ankiDetect.allDecks')
                }}
              </button>
            </div>

            <div class="max-h-56 overflow-y-auto rounded-lg border border-line-subtle bg-background divide-y divide-line-subtle">
              <label
                v-for="d in ankiDecks"
                :key="d.name"
                class="flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-sm hover:bg-lift transition-colors"
              >
                <span class="flex items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    :checked="selectedDecks.includes(d.name)"
                    class="accent-brand shrink-0"
                    @change="toggleDeck(d.name)"
                  />
                  <span class="truncate text-ink">{{ d.name }}</span>
                </span>
                <span class="shrink-0 text-xs text-ink-muted tabular-nums">{{ formatNumber(d.count) }}</span>
              </label>
            </div>

            <div class="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink">
              <label class="inline-flex cursor-pointer items-center gap-2">
                <input
                  v-model="ankiExcludeNew"
                  type="checkbox"
                  class="accent-brand"
                  @change="previewSelectedDeck()"
                />
                <span>{{ t('vocabulary.ankiDetect.excludeNew') }}</span>
              </label>
              <label class="inline-flex cursor-pointer items-center gap-2">
                <input
                  v-model="ankiExcludeSuspended"
                  type="checkbox"
                  class="accent-brand"
                  @change="previewSelectedDeck()"
                />
                <span>{{ t('vocabulary.ankiDetect.excludeSuspended') }}</span>
              </label>
            </div>

            <div
              v-if="ankiDeckCardCount !== null"
              class="mt-3 rounded-lg border border-line-subtle bg-background px-3.5 py-2.5 text-xs text-ink-muted"
            >
              <span class="font-medium text-ink tabular-nums">{{ formatNumber(ankiDeckCardCount) }}</span>
              {{ t('vocabulary.ankiDetect.cardsFound') }}
              <span v-if="ankiSampleValues.length" class="block mt-1 text-sm text-ink truncate" lang="ja">
                {{ ankiSampleValues.join(' · ') }}
              </span>
            </div>
          </div>

          <div class="nd-settings-item">
            <details class="text-xs text-ink-muted">
              <summary class="cursor-pointer font-medium hover:text-ink">
                {{ t('vocabulary.ankiDetect.advanced') }}
              </summary>
              <div class="mt-3 grid gap-3 sm:grid-cols-2">
                <label class="flex flex-col gap-1">
                  {{ t('vocabulary.ankiDetect.pickModel') }}
                  <select
                    v-model="selectedModel"
                    class="nd-select"
                    @change="loadModelFields(selectedModel)"
                  >
                    <option value="">{{ t('vocabulary.ankiDetect.anyModel') }}</option>
                    <option v-for="m in ankiModels" :key="m" :value="m">{{ m }}</option>
                  </select>
                </label>
                <label class="flex flex-col gap-1">
                  {{ t('vocabulary.imports.matureDays') }}
                  <input v-model.number="ankiMatureDays" type="number" min="1" max="365" class="nd-input" />
                </label>
                <label class="flex flex-col gap-1">
                  {{ t('vocabulary.imports.wordField') }}
                  <select
                    v-if="ankiFields.length"
                    v-model="ankiWordField"
                    class="nd-select"
                    @change="previewSelectedDeck()"
                  >
                    <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                  </select>
                  <input v-else v-model="ankiWordField" type="text" class="nd-input" />
                </label>
                <label class="flex flex-col gap-1">
                  {{ t('vocabulary.imports.readingField') }}
                  <select v-if="ankiFields.length" v-model="ankiReadingField" class="nd-select">
                    <option value="">—</option>
                    <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                  </select>
                  <input v-else v-model="ankiReadingField" type="text" class="nd-input" />
                </label>
                <label class="sm:col-span-2 flex flex-col gap-1">
                  {{ t('vocabulary.imports.decksQuery') }}
                  <input v-model="ankiCustomQuery" type="text" placeholder="deck:Mining" class="nd-input" />
                </label>
              </div>
            </details>
          </div>
        </template>

        <div class="nd-settings-item flex flex-col gap-3">
          <div v-if="ankiProgress" class="flex flex-col gap-1.5">
            <div class="flex justify-between text-xs text-ink-muted font-medium">
              <span>{{ ankiProgress.phase }}</span>
              <span class="tabular-nums">
                {{ formatNumber(ankiProgress.done) }} / {{ formatNumber(ankiProgress.total) }}
              </span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-background">
              <div
                class="h-full bg-brand-solid transition-all"
                :style="{
                  width: `${ankiProgress.total > 0 ? Math.round((ankiProgress.done / ankiProgress.total) * 100) : 15}%`,
                }"
              />
            </div>
          </div>

          <button
            type="button"
            :disabled="working || ankiStatus !== 'connected'"
            class="nd-btn-accent w-fit"
            @click="runAnkiImport()"
          >
            <UiBaseIcon :path="mdiRefresh" size="16" />
            {{ t('vocabulary.imports.syncAnki') }}
          </button>
        </div>
      </div>

      <!-- PANEL: Word Sets -->
      <div v-else-if="activePanel === 'sets'" class="nd-settings-group">
        <div class="nd-settings-item">
          <div class="nd-settings-row">
            <p class="nd-settings-row-title">{{ t('vocabulary.wordSets.title') }}</p>
            <button
              v-if="hasProfile && missingRecommendedSets.length > 0"
              type="button"
              :disabled="working"
              class="nd-btn shrink-0"
              @click="activateRecommendedBaseSets()"
            >
              {{ t('vocabulary.recommendedSets.button') }}
            </button>
          </div>
        </div>

        <div v-for="ws in wordSets" :key="ws.id" class="nd-settings-item">
          <div class="nd-settings-row">
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <p class="nd-settings-row-title truncate" :title="ws.description ?? undefined">{{ ws.name }}</p>
              <span class="text-xs text-ink-faint tabular-nums shrink-0">{{ formatNumber(ws.wordCount) }}</span>
              <button
                type="button"
                class="text-xs text-ink-muted hover:text-ink underline shrink-0"
                @click="toggleInspectWordSet(ws.id)"
              >
                {{ inspectedSetId === ws.id ? t('vocabulary.wordSets.hideWords') : t('vocabulary.wordSets.viewWords') }}
              </button>
            </div>

            <fieldset class="inline-flex shrink-0 self-start sm:self-center rounded-lg border border-hairline bg-background p-0.5">
              <button
                v-for="opt in ([null, 'known', 'ignored'] as const)"
                :key="String(opt)"
                type="button"
                :disabled="working"
                class="rounded-md px-3 py-1 text-xs transition-colors disabled:opacity-50"
                :class="
                  ws.subscriptionState === opt
                    ? 'bg-lift-strong text-ink font-medium shadow-sm'
                    : 'text-ink-muted hover:text-ink'
                "
                @click="subscribeWordSet(ws.id, opt)"
              >
                {{
                  opt === null
                    ? t('vocabulary.wordSets.off')
                    : opt === 'known'
                      ? t('vocabulary.counts.known')
                      : t('vocabulary.counts.ignored')
                }}
              </button>
            </fieldset>
          </div>

          <div
            v-if="inspectedSetId === ws.id"
            class="mt-3 max-h-56 overflow-y-auto rounded-lg border border-line-subtle bg-background p-3 text-xs"
          >
            <p v-if="inspectingLoading && inspectedWords.length === 0" class="text-ink-muted py-2 text-center">…</p>
            <div v-else class="flex flex-col divide-y divide-line-subtle">
              <div v-for="w in inspectedWords" :key="w.wordId" class="flex items-baseline justify-between gap-2 py-1.5">
                <div class="min-w-0">
                  <span class="font-medium text-ink" lang="ja">{{ w.headword }}</span>
                  <span v-if="w.reading && w.reading !== w.headword" class="ms-1.5 text-ink-muted" lang="ja">
                    {{ w.reading }}
                  </span>
                  <span v-if="w.gloss" class="ms-2 text-ink-muted">{{ w.gloss }}</span>
                </div>
                <span v-if="w.rank" class="shrink-0 text-[11px] text-ink-faint tabular-nums">
                  #{{ formatNumber(w.rank) }}
                </span>
              </div>
            </div>
            <button
              v-if="inspectedWords.length < inspectedTotal"
              type="button"
              :disabled="inspectingLoading"
              class="mt-2.5 w-full rounded-md border border-line-subtle py-1.5 text-center font-medium text-ink-muted hover:text-ink hover:bg-lift transition-colors"
              @click="loadMoreInspectedWords()"
            >
              {{ t('vocabulary.wordSets.loadMore', { shown: inspectedWords.length, total: formatNumber(inspectedTotal) }) }}
            </button>
          </div>
        </div>
      </div>

      <!-- PANEL: Frequency & Quick Level -->
      <div v-else-if="activePanel === 'frequency'" class="nd-settings-group">
        <div class="nd-settings-item">
          <p class="nd-settings-row-title">{{ t('vocabulary.presets.title') }}</p>
          <p class="nd-settings-row-desc">{{ t('vocabulary.presets.desc') }}</p>
        </div>

        <button
          v-for="preset in LEVEL_PRESETS"
          :key="preset.key"
          type="button"
          :disabled="working || loading"
          class="nd-settings-item w-full text-left transition-colors hover:bg-lift disabled:opacity-50 cursor-pointer"
          @click="applyPreset(preset)"
        >
          <div class="flex items-center justify-between gap-4">
            <div class="min-w-0 flex-1">
              <p class="nd-settings-row-title">{{ t(`vocabulary.presets.${preset.key}.title`) }}</p>
              <p class="nd-settings-row-desc">{{ t(`vocabulary.presets.${preset.key}.desc`) }}</p>
            </div>
            <span
              class="shrink-0 rounded-full border px-2.5 py-0.5 text-xs tabular-nums"
              :class="
                overview?.frequencyBootstrapRank === preset.rank
                  ? 'border-hairline bg-lift-strong text-ink font-medium'
                  : 'border-line-subtle bg-background text-ink-muted'
              "
            >
              ~{{ formatNumber(preset.rank) }}
            </span>
          </div>
        </button>

        <div class="nd-settings-item">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              v-model.number="bootstrapSlider"
              type="range"
              min="0"
              max="10000"
              step="500"
              class="flex-1 accent-brand"
            />
            <span class="min-w-28 text-sm font-medium text-ink tabular-nums">
              {{
                bootstrapSlider > 0
                  ? t('vocabulary.bootstrap.topN', { n: formatNumber(bootstrapSlider) })
                  : t('vocabulary.bootstrap.off')
              }}
            </span>
            <button type="button" :disabled="working" class="nd-btn-accent shrink-0" @click="applyCustomSlider()">
              {{ t('vocabulary.bootstrap.apply') }}
            </button>
          </div>
        </div>
      </div>

      <!-- PANEL: Jiten JSON -->
      <div v-else-if="activePanel === 'jiten'" class="nd-settings-group">
        <div class="nd-settings-item">
          <p class="nd-settings-row-title">Jiten JSON</p>
          <p class="nd-settings-row-desc">{{ t('vocabulary.imports.jitenDesc') }}</p>
          <label
            class="mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-hairline bg-background p-8 text-center transition-colors hover:bg-lift"
          >
            <UiBaseIcon :path="mdiCloudUploadOutline" size="28" class="text-ink-muted" />
            <span class="text-sm font-medium text-ink">{{ t('vocabulary.imports.uploadJiten') }}</span>
            <span class="text-xs text-ink-faint">.json</span>
            <input type="file" accept=".json,application/json" class="hidden" :disabled="working" @change="onJitenUpload" />
          </label>
        </div>
      </div>

      <!-- PANEL: Review -->
      <div v-else-if="activePanel === 'review'" class="nd-settings-group">
        <div class="nd-settings-item">
          <p class="nd-settings-row-title">
            {{ t('vocabulary.review.title') }} ({{ formatNumber(totalUnmatched) }})
          </p>
          <p v-if="totalUnmatched === 0" class="nd-settings-row-desc">{{ t('vocabulary.review.empty') }}</p>
        </div>
        <div v-for="item in unmatched.slice(0, 30)" :key="item.id" class="nd-settings-item">
          <div class="flex items-center justify-between gap-3 text-sm">
            <div class="min-w-0">
              <span class="font-medium text-ink" lang="ja">{{ item.raw }}</span>
              <span class="ms-2 rounded-full border border-line-subtle bg-background px-2 py-0.5 text-[11px] text-ink-muted">
                {{ item.reason }}
              </span>
            </div>
            <button type="button" class="nd-btn shrink-0" @click="saveAlias(item.raw, null)">
              {{ t('vocabulary.review.notAWord') }}
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
