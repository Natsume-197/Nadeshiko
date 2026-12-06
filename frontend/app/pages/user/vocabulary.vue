<script setup lang="ts">
import {
  mdiAlertCircleOutline,
  mdiArrowLeft,
  mdiArrowRight,
  mdiBookOpenPageVariantOutline,
  mdiChartBar,
  mdiCheck,
  mdiCheckCircleOutline,
  mdiCloudUploadOutline,
  mdiConnection,
  mdiContentCopy,
  mdiDeleteOutline,
  mdiDownloadOutline,
  mdiFileDocumentOutline,
  mdiMagnify,
  mdiPlaylistCheck,
  mdiRefresh,
  mdiCreationOutline,
  mdiSync,
  mdiTuneVariant,
} from '@mdi/js';
import { useVocabulary, type WordSetItem } from '~/composables/useVocabulary';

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
  importTextList,
  importFromAnkiConnect,
  saveAlias,
  activateTrial,
  resetAll,
} = useVocabulary();

type MainTab = 'import' | 'sets' | 'words' | 'export';
type ImportSource = null | 'anki' | 'frequency' | 'jiten' | 'text';

const activeTab = ref<MainTab>('import');
const activeImport = ref<ImportSource>(null);
const skippedOnboarding = ref(false);
const banner = ref<{ kind: 'ok' | 'err'; text: string } | null>(null);

// Show the focused first-time onboarding whenever the user has 0 words and hasn't jumped into a specific panel/tab.
const showOnboarding = computed(
  () => Boolean(overview.value) && !hasProfile.value && !skippedOnboarding.value && activeImport.value === null,
);

// Proportional bar percentages for the active hero
const vocabBarSegments = computed(() => {
  const c = overview.value?.counts;
  if (!c) return { known: 0, learning: 0, ignored: 0 };
  const total = c.known + c.learning + c.ignored;
  if (total <= 0) return { known: 0, learning: 0, ignored: 0 };
  return {
    known: (c.known / total) * 100,
    learning: (c.learning / total) * 100,
    ignored: (c.ignored / total) * 100,
  };
});

// Trial days remaining helper
const trialDaysLeft = computed(() => {
  const endsAt = overview.value?.access.trialEndsAt;
  if (!overview.value?.access.trialActive || !endsAt) return null;
  const diffMs = Date.parse(endsAt) - Date.now();
  return Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
});

// Active sources summary
const activeSourcePills = computed(() => {
  const o = overview.value;
  if (!o) return [];
  const pills: Array<{ key: string; label: string; count: string }> = [];
  for (const s of o.sources) {
    if (s.count <= 0) continue;
    const labelMap: Record<string, string> = {
      anki: 'Anki',
      jiten: 'Jiten',
      text: t('vocabulary.sources.text'),
      export: t('vocabulary.sources.export'),
      jpdb: 'JPDB',
      wanikani: 'WaniKani',
    };
    pills.push({
      key: `src-${s.source}`,
      label: labelMap[s.source] ?? s.source,
      count: formatNumber(s.count),
    });
  }
  if (o.counts.activeWordSets > 0) {
    pills.push({
      key: 'word-sets',
      label: t('vocabulary.wordSets.title'),
      count: String(o.counts.activeWordSets),
    });
  }
  if (o.frequencyBootstrapRank && o.frequencyBootstrapRank > 0) {
    pills.push({
      key: 'freq',
      label: t('vocabulary.sources.frequency'),
      count: `Top ${formatNumber(o.frequencyBootstrapRank)}`,
    });
  }
  if (o.counts.manualMarks > 0) {
    pills.push({
      key: 'manual',
      label: t('vocabulary.sources.manual'),
      count: formatNumber(o.counts.manualMarks),
    });
  }
  return pills;
});

const lastAnkiSyncLabel = computed(() => {
  const raw = overview.value?.ankiConfig?.last_refresh_at;
  if (!raw) return null;
  const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(raw)) / 60_000));
  if (diffMin < 2) return t('vocabulary.ankiDetect.syncedJustNow');
  if (diffMin < 60) return t('vocabulary.ankiDetect.syncedMinutesAgo', { n: diffMin });
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return t('vocabulary.ankiDetect.syncedHoursAgo', { n: diffHours });
  return t('vocabulary.ankiDetect.syncedDaysAgo', { n: Math.round(diffHours / 24) });
});

const currentOrigin = computed(() => (import.meta.client ? window.location.origin : 'https://nadeshiko.co'));
const copiedOrigin = ref(false);
async function copyOrigin() {
  if (!import.meta.client) return;
  try {
    await navigator.clipboard.writeText(`"${currentOrigin.value}"`);
    copiedOrigin.value = true;
    setTimeout(() => {
      copiedOrigin.value = false;
    }, 1800);
  } catch {
    // Ignore clipboard errors.
  }
}

// ============================================================
// TAB: IMPORT (AnkiConnect, Frequency, Jiten JSON, Text/TSV)
// ============================================================
const bootstrapSlider = ref(0);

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
  activeImport.value = null;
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
    activeImport.value = null;
    banner.value = { kind: 'ok', text: t('vocabulary.importSummaryJiten', { matched: formatNumber(res.matched) }) };
  }
  input.value = '';
}

// Text / Anki .txt / CSV import
const textImportContent = ref('');
const textImportState = ref<'known' | 'learning' | 'ignored'>('known');
const textImportReplace = ref(false);

async function onTextFileUpload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  textImportContent.value = await file.text();
  input.value = '';
}

async function runTextImport() {
  if (!textImportContent.value.trim()) return;
  banner.value = null;
  const res = await importTextList({
    text: textImportContent.value,
    state: textImportState.value,
    replace: textImportReplace.value,
  });
  if (res) {
    activeImport.value = null;
    banner.value = {
      kind: 'ok',
      text: t('vocabulary.importSummaryText', {
        matched: formatNumber(res.matched),
        unmatched: formatNumber(res.unmatched + res.ambiguous),
      }),
    };
    textImportContent.value = '';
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
    if (res.matched > 0) activeImport.value = null;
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

function openImportSource(source: Exclude<ImportSource, null>) {
  banner.value = null;
  activeTab.value = 'import';
  activeImport.value = source;
  if (source === 'anki' && ankiStatus.value === 'idle') {
    void detectAnki();
  }
}

function jumpToWordSets() {
  skippedOnboarding.value = true;
  activeTab.value = 'sets';
}

const importTiles = computed(() => {
  const ankiCount = overview.value?.sources.find((s) => s.source === 'anki')?.count ?? 0;
  const freqRank = overview.value?.frequencyBootstrapRank ?? 0;
  const jitenCount = overview.value?.sources.find((s) => s.source === 'jiten')?.count ?? 0;
  const textCount = overview.value?.sources.find((s) => s.source === 'text')?.count ?? 0;

  return [
    {
      key: 'anki' as const,
      title: 'AnkiConnect',
      desc: t('vocabulary.tiles.ankiDesc'),
      badge: ankiCount > 0 ? formatNumber(ankiCount) : lastAnkiSyncLabel.value ?? '',
      icon: mdiSync,
      iconBg: 'bg-sky-500/15 text-sky-400',
    },
    {
      key: 'frequency' as const,
      title: t('vocabulary.options.frequencyTitle'),
      desc: t('vocabulary.tiles.frequencyDesc'),
      badge: freqRank > 0 ? `Top ${formatNumber(freqRank)}` : '',
      icon: mdiChartBar,
      iconBg: 'bg-violet-500/15 text-violet-400',
    },
    {
      key: 'jiten' as const,
      title: t('vocabulary.tiles.jitenTitle'),
      desc: t('vocabulary.tiles.jitenDesc'),
      badge: jitenCount > 0 ? formatNumber(jitenCount) : '',
      icon: mdiCloudUploadOutline,
      iconBg: 'bg-emerald-500/15 text-emerald-400',
    },
    {
      key: 'text' as const,
      title: t('vocabulary.tiles.textTitle'),
      desc: t('vocabulary.tiles.textDesc'),
      badge: textCount > 0 ? formatNumber(textCount) : '',
      icon: mdiFileDocumentOutline,
      iconBg: 'bg-amber-500/15 text-amber-400',
    },
  ];
});

// ============================================================
// TAB: WORD SETS (Grouped into JLPT / Frequency / Categories)
// ============================================================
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

const wordSetGroups = computed(() => {
  const jlpt: WordSetItem[] = [];
  const frequency: WordSetItem[] = [];
  const categories: WordSetItem[] = [];

  for (const ws of wordSets.value) {
    if (ws.slug.startsWith('jlpt-')) jlpt.push(ws);
    else if (ws.slug.startsWith('core-') || ws.slug.startsWith('kaishi-')) frequency.push(ws);
    else categories.push(ws);
  }

  return [
    { key: 'jlpt', title: t('vocabulary.wordSets.groups.jlpt'), items: jlpt },
    { key: 'frequency', title: t('vocabulary.wordSets.groups.frequency'), items: frequency },
    { key: 'categories', title: t('vocabulary.wordSets.groups.categories'), items: categories },
  ].filter((g) => g.items.length > 0);
});

const inspectedSetId = ref<number | null>(null);
const inspectedWords = ref<
  Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; jlpt: string | null }>
>([]);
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

// ============================================================
// TAB: MY WORDS (Browse, Quick Search, Review Unmatched)
// ============================================================
const totalUnmatched = computed(() =>
  Object.values(overview.value?.unmatchedByReason ?? {}).reduce((sum, n) => sum + n, 0),
);

const wordSearchQuery = ref('');
const wordSearchResults = ref<
  Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; state: string }>
>([]);
const wordSearching = ref(false);
const wordSearchAttempted = ref(false);

async function runWordSearch() {
  const q = wordSearchQuery.value.trim();
  if (!q) {
    wordSearchResults.value = [];
    wordSearchAttempted.value = false;
    return;
  }
  wordSearching.value = true;
  wordSearchAttempted.value = true;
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
  if (myWords.value.some((w) => w.wordId === wordId)) {
    myWords.value = myWords.value.map((w) => (w.wordId === wordId ? { ...w, state, source: 'manual' } : w));
  }
}

// Browse user's words
interface UserVocabWord {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
  rank: number | null;
  jlpt: string | null;
  state: 'known' | 'learning' | 'ignored' | 'unknown';
  source: string;
}

const browseState = ref<'known' | 'learning' | 'ignored'>('known');
const browseSource = ref<string>('all');
const myWords = ref<UserVocabWord[]>([]);
const myWordsTotal = ref(0);
const myWordsLoading = ref(false);
const showReviewQueue = ref(false);

async function loadMyWords(append = false) {
  myWordsLoading.value = true;
  try {
    const offset = append ? myWords.value.length : 0;
    const params = new URLSearchParams({
      state: browseState.value,
      source: browseSource.value,
      limit: '40',
      offset: String(offset),
    });
    const res = await $fetch<{ total: number; words: UserVocabWord[] }>(`/v1/user/vocabulary/words?${params}`);
    myWords.value = append ? [...myWords.value, ...res.words] : res.words;
    myWordsTotal.value = res.total;
  } catch {
    if (!append) {
      myWords.value = [];
      myWordsTotal.value = 0;
    }
  } finally {
    myWordsLoading.value = false;
  }
}

async function updateBrowsedWord(wordId: number, state: 'known' | 'learning' | 'ignored') {
  await markWord(wordId, state, 'vocabulary-browse');
  if (state !== browseState.value) {
    myWords.value = myWords.value.filter((w) => w.wordId !== wordId);
    myWordsTotal.value = Math.max(0, myWordsTotal.value - 1);
  } else {
    myWords.value = myWords.value.map((w) => (w.wordId === wordId ? { ...w, state, source: 'manual' } : w));
  }
}

watch([browseState, browseSource], () => {
  if (activeTab.value === 'words') {
    void loadMyWords(false);
  }
});

watch(activeTab, (tab) => {
  banner.value = null;
  if (tab === 'words' && myWords.value.length === 0 && hasProfile.value) {
    void loadMyWords(false);
  }
});

// ============================================================
// TAB: EXPORT & RESET
// ============================================================
const exportState = ref<'all' | 'known' | 'learning' | 'ignored'>('all');

function downloadExport(format: 'json' | 'txt') {
  if (!import.meta.client) return;
  const params = new URLSearchParams({ format, state: exportState.value });
  window.location.href = `/v1/user/vocabulary/export?${params.toString()}`;
}

async function confirmReset() {
  if (!confirm(t('vocabulary.confirmReset'))) return;
  await resetAll();
  bootstrapSlider.value = 0;
  myWords.value = [];
  myWordsTotal.value = 0;
  activeImport.value = null;
  skippedOnboarding.value = false;
  activeTab.value = 'import';
  banner.value = null;
}

onMounted(async () => {
  const data = await loadOverview(true);
  if (!data?.enabled) {
    await navigateTo(localePath('/user/settings'), { replace: true });
    return;
  }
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
</script>

<template>
  <div>
    <!-- ============================================================ -->
    <!-- FIRST-TIME ONBOARDING (when 0 words & no import panel open)  -->
    <!-- ============================================================ -->
    <template v-if="showOnboarding">
      <!-- Intro + What this unlocks -->
      <section class="mb-6">
        <p class="text-sm sm:text-[15px] text-ink-muted leading-relaxed max-w-2xl">
          {{ t('vocabulary.onboarding.subtitle') }}
        </p>

        <div class="mt-4 flex flex-wrap gap-2">
          <span class="inline-flex items-center gap-1.5 rounded-full bg-card border border-line-subtle px-3 py-1 text-xs text-ink-muted">
            <span class="size-1.5 rounded-full bg-emerald-400" />
            {{ t('vocabulary.onboarding.benefitCoverage') }}
          </span>
          <span class="inline-flex items-center gap-1.5 rounded-full bg-card border border-line-subtle px-3 py-1 text-xs text-ink-muted">
            <span class="size-1.5 rounded-full bg-sky-400" />
            {{ t('vocabulary.onboarding.benefitBadges') }}
          </span>
          <span class="inline-flex items-center gap-1.5 rounded-full bg-card border border-line-subtle px-3 py-1 text-xs text-ink-muted">
            <span class="size-1.5 rounded-full bg-brand-solid" />
            {{ t('vocabulary.onboarding.benefitSearch') }}
          </span>
        </div>
      </section>

      <!-- Path 1: Primary Featured Option — AnkiConnect -->
      <section class="nd-settings-section">
        <div class="nd-settings-group">
          <div class="nd-settings-item p-5 sm:p-6">
            <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex items-start gap-3.5 min-w-0">
                <div class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                  <UiBaseIcon :path="mdiSync" size="22" />
                </div>
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="text-base font-semibold text-ink">{{ t('vocabulary.onboarding.ankiTitle') }}</h2>
                    <span class="rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-400">
                      {{ t('vocabulary.tiles.recommended') }}
                    </span>
                  </div>
                  <p class="mt-1 text-xs sm:text-[13px] leading-relaxed text-ink-muted max-w-xl">
                    {{ t('vocabulary.onboarding.ankiDesc') }}
                  </p>
                </div>
              </div>
              <button
                type="button"
                class="nd-btn-accent shrink-0"
                @click="openImportSource('anki')"
              >
                {{ t('vocabulary.onboarding.connectAnki') }}
                <UiBaseIcon :path="mdiArrowRight" size="15" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Path 2: Instant 1-Click Start — Pick your approximate level -->
      <section class="nd-settings-section">
        <div class="nd-settings-group">
          <div class="nd-settings-item p-5 sm:p-6">
            <div class="flex items-start gap-3.5 mb-4">
              <div class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-400">
                <UiBaseIcon :path="mdiCreationOutline" size="22" />
              </div>
              <div class="min-w-0">
                <h2 class="text-base font-semibold text-ink">{{ t('vocabulary.onboarding.quickTitle') }}</h2>
                <p class="mt-0.5 text-xs sm:text-[13px] leading-relaxed text-ink-muted">
                  {{ t('vocabulary.onboarding.quickDesc') }}
                </p>
              </div>
            </div>

            <div class="grid gap-2.5 sm:grid-cols-2">
              <button
                v-for="preset in LEVEL_PRESETS"
                :key="preset.key"
                type="button"
                :disabled="working || loading"
                class="group flex flex-col justify-between rounded-xl border border-line-subtle bg-background p-4 text-left transition-colors hover:border-hairline hover:bg-lift disabled:opacity-50 cursor-pointer"
                @click="applyPreset(preset)"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-semibold text-ink group-hover:text-brand transition-colors">
                    {{ t(`vocabulary.presets.${preset.key}.title`) }}
                  </span>
                  <span class="text-xs text-ink-faint tabular-nums">~{{ formatNumber(preset.rank) }}</span>
                </div>
                <p class="mt-1 text-xs text-ink-muted leading-relaxed">
                  {{ t(`vocabulary.presets.${preset.key}.desc`) }}
                </p>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Path 3: Migrating from Jiten / Text / Word Sets -->
      <section class="nd-settings-section">
        <div class="nd-settings-group">
          <div class="nd-settings-item">
            <div class="nd-settings-row">
              <div class="min-w-0">
                <p class="nd-settings-row-title">{{ t('vocabulary.onboarding.otherTitle') }}</p>
                <p class="nd-settings-row-desc">{{ t('vocabulary.onboarding.otherDesc') }}</p>
              </div>
              <div class="flex flex-wrap items-center gap-2 shrink-0">
                <button type="button" class="nd-btn" @click="openImportSource('jiten')">
                  <UiBaseIcon :path="mdiCloudUploadOutline" size="15" />
                  Jiten JSON
                </button>
                <button type="button" class="nd-btn" @click="openImportSource('text')">
                  <UiBaseIcon :path="mdiFileDocumentOutline" size="15" />
                  .txt / CSV
                </button>
                <button type="button" class="nd-btn" @click="jumpToWordSets()">
                  <UiBaseIcon :path="mdiPlaylistCheck" size="15" />
                  {{ t('vocabulary.wordSets.title') }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>

    <!-- ============================================================ -->
    <!-- ACTIVE PROFILE DASHBOARD (or focused import panel)           -->
    <!-- ============================================================ -->
    <template v-else>
      <!-- HERO SUMMARY (only when user has a profile, or when banner is shown) -->
      <section v-if="hasProfile || banner" class="nd-settings-section">
        <div class="nd-settings-group">
          <div v-if="hasProfile && overview" class="nd-settings-item p-5 sm:p-6">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div class="flex flex-wrap items-baseline gap-x-7 gap-y-3">
                <div>
                  <div class="flex items-center gap-1.5 text-xs text-ink-muted">
                    <span class="size-2 rounded-full bg-emerald-400" />
                    <span>{{ t('vocabulary.counts.known') }}</span>
                  </div>
                  <p class="text-3xl font-semibold tracking-tight text-ink tabular-nums mt-0.5">
                    {{ formatNumber(overview.counts.known) }}
                  </p>
                </div>
                <div>
                  <div class="flex items-center gap-1.5 text-xs text-ink-muted">
                    <span class="size-2 rounded-full bg-sky-400" />
                    <span>{{ t('vocabulary.counts.learning') }}</span>
                  </div>
                  <p class="text-xl font-semibold text-ink tabular-nums mt-0.5">
                    {{ formatNumber(overview.counts.learning) }}
                  </p>
                </div>
                <div>
                  <div class="flex items-center gap-1.5 text-xs text-ink-muted">
                    <span class="size-2 rounded-full bg-ink-faint" />
                    <span>{{ t('vocabulary.counts.ignored') }}</span>
                  </div>
                  <p class="text-xl font-semibold text-ink-muted tabular-nums mt-0.5">
                    {{ formatNumber(overview.counts.ignored) }}
                  </p>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2 shrink-0">
                <span
                  v-if="trialDaysLeft !== null"
                  class="rounded-full bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-400 tabular-nums"
                >
                  {{ t('vocabulary.trialDaysLeft', { n: trialDaysLeft }) }}
                </span>
                <button
                  v-if="overview.access.trialAvailable"
                  type="button"
                  :disabled="working"
                  class="nd-btn-accent"
                  @click="activateTrial()"
                >
                  {{ t('vocabulary.startTrial') }}
                </button>
                <NuxtLink :to="localePath('/media')" class="nd-btn">
                  {{ t('vocabulary.openMediaCoverage') }}
                </NuxtLink>
                <NuxtLink
                  :to="localePath('/search')"
                  :class="overview.access.trialAvailable ? 'nd-btn' : 'nd-btn-accent'"
                >
                  {{ t('vocabulary.openSearch') }}
                  <UiBaseIcon :path="mdiArrowRight" size="15" />
                </NuxtLink>
              </div>
            </div>

            <!-- Proportional visual bar -->
            <div class="mt-4 flex h-1.5 w-full overflow-hidden rounded-full bg-background">
              <div
                v-if="vocabBarSegments.known > 0"
                class="h-full bg-emerald-400 transition-all duration-300"
                :style="{ width: `${vocabBarSegments.known}%` }"
              />
              <div
                v-if="vocabBarSegments.learning > 0"
                class="h-full bg-sky-400 transition-all duration-300"
                :style="{ width: `${vocabBarSegments.learning}%` }"
              />
              <div
                v-if="vocabBarSegments.ignored > 0"
                class="h-full bg-ink-faint/50 transition-all duration-300"
                :style="{ width: `${vocabBarSegments.ignored}%` }"
              />
            </div>

            <!-- Active sources strip -->
            <div v-if="activeSourcePills.length > 0" class="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <span
                v-for="pill in activeSourcePills"
                :key="pill.key"
                class="inline-flex items-center gap-1.5"
              >
                <span class="text-ink-faint">{{ pill.label }}</span>
                <span class="font-medium text-ink-muted tabular-nums">{{ pill.count }}</span>
              </span>
              <span v-if="lastAnkiSyncLabel" class="ms-auto text-ink-faint">
                {{ lastAnkiSyncLabel }}
              </span>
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

      <!-- CLEAN UNDERLINE TABS (only when user has a profile or skipped onboarding) -->
      <nav
        v-if="hasProfile || skippedOnboarding"
        :aria-label="t('vocabulary.tabs.ariaLabel')"
        class="mb-6 flex items-center gap-1 overflow-x-auto border-b border-line-subtle"
      >
        <button
          type="button"
          class="inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap transition-colors cursor-pointer -mb-px"
          :class="
            activeTab === 'import'
              ? 'border-brand-solid text-ink font-semibold'
              : 'border-transparent text-ink-muted hover:text-ink'
          "
          @click="
            activeTab = 'import';
            activeImport = null;
          "
        >
          <UiBaseIcon :path="mdiCloudUploadOutline" size="16" />
          {{ t('vocabulary.tabs.import') }}
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap transition-colors cursor-pointer -mb-px"
          :class="
            activeTab === 'sets'
              ? 'border-brand-solid text-ink font-semibold'
              : 'border-transparent text-ink-muted hover:text-ink'
          "
          @click="activeTab = 'sets'"
        >
          <UiBaseIcon :path="mdiPlaylistCheck" size="16" />
          {{ t('vocabulary.tabs.wordSets') }}
          <span
            v-if="overview && overview.counts.activeWordSets > 0"
            class="rounded-full bg-lift-strong px-1.5 py-0.2 text-[11px] text-ink-muted tabular-nums"
          >
            {{ overview.counts.activeWordSets }}
          </span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap transition-colors cursor-pointer -mb-px"
          :class="
            activeTab === 'words'
              ? 'border-brand-solid text-ink font-semibold'
              : 'border-transparent text-ink-muted hover:text-ink'
          "
          @click="activeTab = 'words'"
        >
          <UiBaseIcon :path="mdiBookOpenPageVariantOutline" size="16" />
          {{ t('vocabulary.tabs.myWords') }}
          <span
            v-if="totalUnmatched > 0"
            class="rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[11px] font-medium text-amber-400 tabular-nums"
          >
            {{ formatNumber(totalUnmatched) }}
          </span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap transition-colors cursor-pointer -mb-px"
          :class="
            activeTab === 'export'
              ? 'border-brand-solid text-ink font-semibold'
              : 'border-transparent text-ink-muted hover:text-ink'
          "
          @click="activeTab = 'export'"
        >
          <UiBaseIcon :path="mdiDownloadOutline" size="16" />
          {{ t('vocabulary.tabs.export') }}
        </button>
      </nav>

      <!-- ============================================================ -->
      <!-- TAB 1: IMPORT                                                -->
      <!-- ============================================================ -->
      <template v-if="activeTab === 'import'">
        <!-- 2x2 Source Tiles Grid -->
        <section v-if="activeImport === null" class="nd-settings-section">
          <div class="grid gap-3 sm:grid-cols-2">
            <button
              v-for="tile in importTiles"
              :key="tile.key"
              type="button"
              class="group flex flex-col justify-between rounded-xl border border-line-subtle bg-card p-5 text-left transition-colors hover:border-hairline hover:bg-lift cursor-pointer"
              @click="openImportSource(tile.key)"
            >
              <div>
                <div class="flex items-start justify-between gap-3">
                  <div
                    class="flex size-10 items-center justify-center rounded-xl transition-transform group-hover:scale-[1.03]"
                    :class="tile.iconBg"
                  >
                    <UiBaseIcon :path="tile.icon" size="20" />
                  </div>
                  <span
                    v-if="tile.badge"
                    class="rounded-full bg-background border border-line-subtle px-2.5 py-0.5 text-xs font-medium text-ink tabular-nums"
                  >
                    {{ tile.badge }}
                  </span>
                </div>
                <p class="mt-3.5 text-sm font-semibold text-ink">{{ tile.title }}</p>
                <p class="mt-1 text-xs sm:text-[13px] leading-relaxed text-ink-muted">{{ tile.desc }}</p>
              </div>
              <div class="mt-4 flex items-center gap-1 text-xs font-medium text-ink-muted group-hover:text-ink transition-colors">
                <span>{{ t('vocabulary.tiles.configure') }}</span>
                <UiBaseIcon :path="mdiArrowRight" size="14" />
              </div>
            </button>
          </div>
        </section>

        <!-- Focused Import Panel -->
        <section v-else class="nd-settings-section">
          <div class="mb-3">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink transition-colors cursor-pointer"
              @click="activeImport = null"
            >
              <UiBaseIcon :path="mdiArrowLeft" size="15" />
              {{ hasProfile ? t('vocabulary.options.backToImport') : t('vocabulary.options.back') }}
            </button>
          </div>

          <!-- PANEL: AnkiConnect -->
          <div v-if="activeImport === 'anki'" class="nd-settings-group">
            <div class="nd-settings-item">
              <div class="nd-settings-row">
                <div class="flex items-center gap-3 min-w-0 flex-1">
                  <div class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
                    <UiBaseIcon :path="mdiSync" size="20" />
                  </div>
                  <div class="min-w-0">
                    <p class="nd-settings-row-title">AnkiConnect</p>
                    <p class="nd-settings-row-desc">{{ t('vocabulary.imports.readOnly') }}</p>
                  </div>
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

            <!-- Actionable CORS & Setup Guide when offline -->
            <div v-if="ankiStatus === 'offline'" class="nd-settings-item">
              <p class="text-sm font-medium text-ink">{{ t('vocabulary.ankiDetect.setupTitle') }}</p>
              <ol class="mt-2.5 space-y-2 text-xs sm:text-[13px] text-ink-muted list-decimal list-inside">
                <li>{{ t('vocabulary.ankiDetect.step1') }}</li>
                <li>{{ t('vocabulary.ankiDetect.step2') }}</li>
                <li>{{ t('vocabulary.ankiDetect.step3') }}</li>
              </ol>
              <div class="mt-3 flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-background px-3 py-2">
                <code class="text-xs text-ink select-all truncate">"{{ currentOrigin }}"</code>
                <button type="button" class="nd-btn h-7 px-2.5 text-xs shrink-0" @click="copyOrigin()">
                  <UiBaseIcon :path="copiedOrigin ? mdiCheck : mdiContentCopy" size="14" />
                  {{ copiedOrigin ? t('vocabulary.ankiDetect.copied') : t('vocabulary.ankiDetect.copy') }}
                </button>
              </div>
            </div>

            <template v-if="ankiStatus === 'connected'">
              <div class="nd-settings-item">
                <div class="flex items-center justify-between gap-2 mb-2">
                  <p class="nd-settings-row-title">{{ t('vocabulary.ankiDetect.pickDeck') }}</p>
                  <button
                    type="button"
                    class="text-xs font-medium text-brand hover:underline cursor-pointer"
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

                <div class="mt-4 grid gap-3 sm:grid-cols-2">
                  <label class="flex flex-col gap-1 text-xs text-ink-muted">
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
                  <label class="flex flex-col gap-1 text-xs text-ink-muted">
                    {{ t('vocabulary.imports.readingField') }}
                    <select v-if="ankiFields.length" v-model="ankiReadingField" class="nd-select">
                      <option value="">—</option>
                      <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                    </select>
                    <input v-else v-model="ankiReadingField" type="text" class="nd-input" />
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

          <!-- PANEL: Frequency & Quick Level -->
          <div v-else-if="activeImport === 'frequency'" class="nd-settings-group">
            <div class="nd-settings-item">
              <p class="nd-settings-row-title">{{ t('vocabulary.presets.title') }}</p>
              <p class="nd-settings-row-desc">{{ t('vocabulary.presets.desc') }}</p>

              <div class="mt-4 grid gap-2.5 sm:grid-cols-2">
                <button
                  v-for="preset in LEVEL_PRESETS"
                  :key="preset.key"
                  type="button"
                  :disabled="working || loading"
                  class="flex flex-col justify-between rounded-xl border p-4 text-left transition-colors disabled:opacity-50 cursor-pointer"
                  :class="
                    overview?.frequencyBootstrapRank === preset.rank
                      ? 'border-hairline bg-lift-strong'
                      : 'border-line-subtle bg-background hover:bg-lift'
                  "
                  @click="applyPreset(preset)"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-sm font-semibold text-ink">{{ t(`vocabulary.presets.${preset.key}.title`) }}</span>
                    <span class="rounded-full border border-line-subtle bg-card px-2 py-0.5 text-xs text-ink-muted tabular-nums">
                      ~{{ formatNumber(preset.rank) }}
                    </span>
                  </div>
                  <p class="mt-1 text-xs text-ink-muted leading-relaxed">
                    {{ t(`vocabulary.presets.${preset.key}.desc`) }}
                  </p>
                </button>
              </div>
            </div>

            <div class="nd-settings-item">
              <p class="nd-settings-row-title mb-2">{{ t('vocabulary.bootstrap.customRange') }}</p>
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

          <!-- PANEL: Jiten / Backup JSON -->
          <div v-else-if="activeImport === 'jiten'" class="nd-settings-group">
            <div class="nd-settings-item">
              <p class="nd-settings-row-title">{{ t('vocabulary.tiles.jitenTitle') }}</p>
              <p class="nd-settings-row-desc">{{ t('vocabulary.imports.jitenDesc') }}</p>
              <label
                class="mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-hairline bg-background p-8 text-center transition-colors hover:bg-lift"
              >
                <UiBaseIcon :path="mdiCloudUploadOutline" size="28" class="text-emerald-400" />
                <span class="text-sm font-medium text-ink">{{ t('vocabulary.imports.uploadJiten') }}</span>
                <span class="text-xs text-ink-faint">.json</span>
                <input type="file" accept=".json,application/json" class="hidden" :disabled="working" @change="onJitenUpload" />
              </label>
            </div>
          </div>

          <!-- PANEL: Text / Anki .txt / CSV -->
          <div v-else-if="activeImport === 'text'" class="nd-settings-group">
            <div class="nd-settings-item">
              <div class="nd-settings-row">
                <div class="min-w-0 flex-1">
                  <p class="nd-settings-row-title">{{ t('vocabulary.tiles.textTitle') }}</p>
                  <p class="nd-settings-row-desc">{{ t('vocabulary.imports.textDesc') }}</p>
                </div>
                <label class="nd-btn cursor-pointer shrink-0">
                  <UiBaseIcon :path="mdiCloudUploadOutline" size="15" />
                  {{ t('vocabulary.imports.loadFile') }}
                  <input
                    type="file"
                    accept=".txt,.csv,.tsv,text/plain,text/csv"
                    class="hidden"
                    :disabled="working"
                    @change="onTextFileUpload"
                  />
                </label>
              </div>

              <textarea
                v-model="textImportContent"
                rows="7"
                :placeholder="t('vocabulary.imports.textPlaceholder')"
                class="nd-input mt-4 w-full font-mono text-xs leading-relaxed"
                lang="ja"
              />

              <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div class="flex flex-wrap items-center gap-4">
                  <div class="flex items-center gap-2 text-xs text-ink-muted">
                    <span>{{ t('vocabulary.imports.importAs') }}</span>
                    <fieldset class="inline-flex rounded-lg border border-hairline bg-background p-0.5">
                      <button
                        v-for="st in (['known', 'learning', 'ignored'] as const)"
                        :key="st"
                        type="button"
                        class="rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer"
                        :class="
                          textImportState === st
                            ? 'bg-lift-strong text-ink font-medium shadow-sm'
                            : 'text-ink-muted hover:text-ink'
                        "
                        @click="textImportState = st"
                      >
                        {{ t(`vocabulary.counts.${st}`) }}
                      </button>
                    </fieldset>
                  </div>

                  <label class="inline-flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
                    <input v-model="textImportReplace" type="checkbox" class="accent-brand" />
                    <span>{{ t('vocabulary.imports.replacePreviousText') }}</span>
                  </label>
                </div>

                <button
                  type="button"
                  :disabled="working || !textImportContent.trim()"
                  class="nd-btn-accent"
                  @click="runTextImport()"
                >
                  {{ t('vocabulary.imports.importTextButton') }}
                </button>
              </div>
            </div>
          </div>
        </section>
      </template>

      <!-- ============================================================ -->
      <!-- TAB 2: WORD SETS (Grouped + Descriptions + Quick Mark)       -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'sets'">
        <section v-if="missingRecommendedSets.length > 0" class="nd-settings-section">
          <div class="nd-settings-card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <p class="nd-settings-row-title">{{ t('vocabulary.recommendedSets.title') }}</p>
              <p class="nd-settings-row-desc">{{ t('vocabulary.recommendedSets.desc') }}</p>
            </div>
            <button
              type="button"
              :disabled="working"
              class="nd-btn-accent shrink-0"
              @click="activateRecommendedBaseSets()"
            >
              {{ t('vocabulary.recommendedSets.button') }}
            </button>
          </div>
        </section>

        <section v-for="group in wordSetGroups" :key="group.key" class="nd-settings-section">
          <h2 class="nd-settings-section-label">{{ group.title }}</h2>
          <div class="nd-settings-group">
            <div v-for="ws in group.items" :key="ws.id" class="nd-settings-item">
              <div class="nd-settings-row">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <p class="nd-settings-row-title">{{ ws.name }}</p>
                    <span class="rounded-full border border-line-subtle bg-background px-2 py-0.5 text-[11px] text-ink-muted tabular-nums">
                      {{ formatNumber(ws.wordCount) }}
                    </span>
                    <button
                      type="button"
                      class="text-xs text-ink-muted hover:text-ink underline cursor-pointer"
                      @click="toggleInspectWordSet(ws.id)"
                    >
                      {{ inspectedSetId === ws.id ? t('vocabulary.wordSets.hideWords') : t('vocabulary.wordSets.viewWords') }}
                    </button>
                  </div>
                  <p v-if="ws.description" class="nd-settings-row-desc">{{ ws.description }}</p>
                </div>

                <fieldset class="inline-flex shrink-0 self-start sm:self-center rounded-lg border border-hairline bg-background p-0.5">
                  <button
                    v-for="opt in ([null, 'known', 'ignored'] as const)"
                    :key="String(opt)"
                    type="button"
                    :disabled="working"
                    class="rounded-md px-3 py-1 text-xs transition-colors disabled:opacity-50 cursor-pointer"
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

              <!-- Interactive Word Set Inspector -->
              <div
                v-if="inspectedSetId === ws.id"
                class="mt-3 max-h-72 overflow-y-auto rounded-lg border border-line-subtle bg-background p-3 text-xs"
              >
                <p v-if="inspectingLoading && inspectedWords.length === 0" class="text-ink-muted py-3 text-center">…</p>
                <div v-else class="flex flex-col divide-y divide-line-subtle">
                  <div
                    v-for="w in inspectedWords"
                    :key="w.wordId"
                    class="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <div class="min-w-0 flex-1">
                      <span class="font-medium text-sm text-ink" lang="ja">{{ w.headword }}</span>
                      <span v-if="w.reading && w.reading !== w.headword" class="ms-1.5 text-ink-muted" lang="ja">
                        {{ w.reading }}
                      </span>
                      <span v-if="w.gloss" class="ms-2 text-ink-muted">{{ w.gloss }}</span>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <span v-if="w.rank" class="text-[11px] text-ink-faint tabular-nums">#{{ formatNumber(w.rank) }}</span>
                      <button
                        type="button"
                        class="rounded border border-line-subtle px-2 py-0.5 text-[11px] text-ink-muted hover:text-ink hover:bg-lift cursor-pointer"
                        @click="markWord(w.wordId, 'known', 'word-set-inspector')"
                      >
                        {{ t('vocabulary.counts.known') }}
                      </button>
                      <button
                        type="button"
                        class="rounded border border-line-subtle px-2 py-0.5 text-[11px] text-ink-muted hover:text-ink hover:bg-lift cursor-pointer"
                        @click="markWord(w.wordId, 'ignored', 'word-set-inspector')"
                      >
                        {{ t('vocabulary.counts.ignored') }}
                      </button>
                    </div>
                  </div>
                </div>
                <button
                  v-if="inspectedWords.length < inspectedTotal"
                  type="button"
                  :disabled="inspectingLoading"
                  class="mt-2.5 w-full rounded-md border border-line-subtle py-1.5 text-center font-medium text-ink-muted hover:text-ink hover:bg-lift transition-colors cursor-pointer"
                  @click="loadMoreInspectedWords()"
                >
                  {{ t('vocabulary.wordSets.loadMore', { shown: inspectedWords.length, total: formatNumber(inspectedTotal) }) }}
                </button>
              </div>
            </div>
          </div>
        </section>
      </template>

      <!-- ============================================================ -->
      <!-- TAB 3: MY WORDS (Quick Lookup + Review Queue + Word Browser) -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'words'">
        <!-- To Review Banner / Resolver -->
        <section v-if="totalUnmatched > 0" class="nd-settings-section">
          <div class="nd-settings-group">
            <div class="nd-settings-item">
              <div class="nd-settings-row">
                <div class="flex items-start gap-2.5 min-w-0">
                  <UiBaseIcon :path="mdiTuneVariant" size="18" class="shrink-0 text-amber-400 mt-0.5" />
                  <div class="min-w-0">
                    <p class="nd-settings-row-title">
                      {{ t('vocabulary.review.title') }} ({{ formatNumber(totalUnmatched) }})
                    </p>
                    <p class="nd-settings-row-desc">{{ t('vocabulary.review.desc') }}</p>
                  </div>
                </div>
                <button
                  type="button"
                  class="nd-btn shrink-0"
                  @click="showReviewQueue = !showReviewQueue"
                >
                  {{ showReviewQueue ? t('vocabulary.wordSets.hideWords') : t('vocabulary.review.openQueue') }}
                </button>
              </div>
            </div>

            <template v-if="showReviewQueue">
              <div v-for="item in unmatched.slice(0, 30)" :key="item.id" class="nd-settings-item">
                <div class="flex flex-wrap items-start justify-between gap-3 text-sm">
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-medium text-ink" lang="ja">{{ item.raw }}</span>
                      <span class="rounded-full border border-line-subtle bg-background px-2 py-0.5 text-[11px] text-ink-muted">
                        {{ t(`vocabulary.review.reasons.${item.reason}`, item.reason) }}
                      </span>
                    </div>

                    <div
                      v-if="item.candidateDetails && item.candidateDetails.length > 0"
                      class="mt-2.5 flex flex-wrap gap-1.5"
                    >
                      <button
                        v-for="cand in item.candidateDetails"
                        :key="cand.wordId"
                        type="button"
                        :disabled="working"
                        class="inline-flex items-center gap-1.5 rounded-lg border border-line-subtle bg-background px-2.5 py-1 text-xs hover:border-hairline hover:bg-lift transition-colors cursor-pointer"
                        @click="saveAlias(item.raw, cand.wordId)"
                      >
                        <span class="font-medium text-ink" lang="ja">{{ cand.headword }}</span>
                        <span v-if="cand.reading && cand.reading !== cand.headword" class="text-ink-muted" lang="ja">
                          {{ cand.reading }}
                        </span>
                        <span v-if="cand.gloss" class="text-ink-faint truncate max-w-48">{{ cand.gloss }}</span>
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    :disabled="working"
                    class="nd-btn shrink-0"
                    @click="saveAlias(item.raw, null)"
                  >
                    {{ t('vocabulary.review.notAWord') }}
                  </button>
                </div>
              </div>
            </template>
          </div>
        </section>

        <!-- Quick Word Check / Mark -->
        <section class="nd-settings-section">
          <h2 class="nd-settings-section-label">{{ t('vocabulary.wordSearch.label') }}</h2>
          <div class="nd-settings-group">
            <div class="nd-settings-item">
              <form class="flex gap-2" @submit.prevent="runWordSearch()">
                <div class="relative flex-1">
                  <input
                    v-model="wordSearchQuery"
                    type="search"
                    :placeholder="t('vocabulary.wordSearch.placeholder')"
                    class="nd-input w-full"
                  />
                </div>
                <button type="submit" :disabled="wordSearching" class="nd-btn shrink-0">
                  <UiBaseIcon :path="mdiMagnify" size="16" />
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
                  class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                >
                  <div class="min-w-0">
                    <span class="font-medium text-sm text-ink" lang="ja">{{ w.headword }}</span>
                    <span v-if="w.reading && w.reading !== w.headword" class="ms-1.5 text-ink-muted" lang="ja">
                      {{ w.reading }}
                    </span>
                    <span v-if="w.gloss" class="ms-2 text-ink-muted">{{ w.gloss }}</span>
                  </div>
                  <fieldset class="inline-flex shrink-0 rounded-lg border border-hairline bg-card p-0.5">
                    <button
                      v-for="st in (['known', 'learning', 'ignored'] as const)"
                      :key="st"
                      type="button"
                      class="rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer"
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
              <p v-else-if="wordSearchAttempted && !wordSearching" class="mt-2.5 text-xs text-ink-muted">
                {{ t('vocabulary.wordSearch.noResults') }}
              </p>
            </div>
          </div>
        </section>

        <!-- Browse My Words -->
        <section class="nd-settings-section">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-2 px-1">
            <h2 class="text-[13px] font-semibold text-ink-muted">
              {{ t('vocabulary.browse.title') }}
              <span v-if="myWordsTotal > 0" class="font-normal text-ink-faint tabular-nums">
                ({{ formatNumber(myWordsTotal) }})
              </span>
            </h2>
          </div>

          <div class="nd-settings-group">
            <div class="nd-settings-item">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <fieldset class="inline-flex rounded-lg border border-hairline bg-background p-0.5">
                  <button
                    v-for="st in (['known', 'learning', 'ignored'] as const)"
                    :key="st"
                    type="button"
                    class="rounded-md px-3 py-1 text-xs transition-colors cursor-pointer"
                    :class="
                      browseState === st
                        ? 'bg-lift-strong text-ink font-medium shadow-sm'
                        : 'text-ink-muted hover:text-ink'
                    "
                    @click="browseState = st"
                  >
                    {{ t(`vocabulary.counts.${st}`) }}
                  </button>
                </fieldset>

                <select v-model="browseSource" class="nd-select text-xs">
                  <option value="all">{{ t('vocabulary.browse.allSources') }}</option>
                  <option value="anki">Anki</option>
                  <option value="jiten">Jiten</option>
                  <option value="text">{{ t('vocabulary.sources.text') }}</option>
                  <option value="manual">{{ t('vocabulary.sources.manual') }}</option>
                  <option value="word_set">{{ t('vocabulary.wordSets.title') }}</option>
                  <option value="frequency">{{ t('vocabulary.sources.frequency') }}</option>
                </select>
              </div>
            </div>

            <div v-if="myWordsLoading && myWords.length === 0" class="nd-settings-item text-center text-xs text-ink-muted py-8">
              …
            </div>

            <div v-else-if="myWords.length === 0" class="nd-settings-item text-center text-xs text-ink-muted py-8">
              {{ t('vocabulary.browse.empty') }}
            </div>

            <template v-else>
              <div
                v-for="w in myWords"
                :key="w.wordId"
                class="nd-settings-item py-3"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-baseline gap-2">
                      <span class="font-medium text-sm text-ink" lang="ja">{{ w.headword }}</span>
                      <span v-if="w.reading && w.reading !== w.headword" class="text-xs text-ink-muted" lang="ja">
                        {{ w.reading }}
                      </span>
                      <span v-if="w.rank" class="text-[11px] text-ink-faint tabular-nums">#{{ formatNumber(w.rank) }}</span>
                      <span class="rounded-full border border-line-subtle bg-background px-2 py-0.2 text-[11px] text-ink-faint">
                        {{ w.source }}
                      </span>
                    </div>
                    <p v-if="w.gloss" class="text-xs text-ink-muted truncate mt-0.5">{{ w.gloss }}</p>
                  </div>

                  <fieldset class="inline-flex shrink-0 rounded-lg border border-hairline bg-background p-0.5">
                    <button
                      v-for="st in (['known', 'learning', 'ignored'] as const)"
                      :key="st"
                      type="button"
                      :disabled="working"
                      class="rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer"
                      :class="
                        w.state === st
                          ? 'bg-lift-strong text-ink font-medium shadow-sm'
                          : 'text-ink-muted hover:text-ink'
                      "
                      @click="updateBrowsedWord(w.wordId, st)"
                    >
                      {{ t(`vocabulary.counts.${st}`) }}
                    </button>
                  </fieldset>
                </div>
              </div>

              <div v-if="myWords.length < myWordsTotal" class="nd-settings-item">
                <button
                  type="button"
                  :disabled="myWordsLoading"
                  class="nd-btn w-full"
                  @click="loadMyWords(true)"
                >
                  {{ t('vocabulary.wordSets.loadMore', { shown: formatNumber(myWords.length), total: formatNumber(myWordsTotal) }) }}
                </button>
              </div>
            </template>
          </div>
        </section>
      </template>

      <!-- ============================================================ -->
      <!-- TAB 4: EXPORT & RESET                                        -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'export'">
        <section class="nd-settings-section">
          <h2 class="nd-settings-section-label">{{ t('vocabulary.export.sectionTitle') }}</h2>
          <div class="nd-settings-group">
            <div class="nd-settings-item">
              <div class="nd-settings-row">
                <div class="min-w-0 flex-1">
                  <p class="nd-settings-row-title">{{ t('vocabulary.export.filterLabel') }}</p>
                  <p class="nd-settings-row-desc">{{ t('vocabulary.export.filterDesc') }}</p>
                </div>
                <fieldset class="inline-flex shrink-0 rounded-lg border border-hairline bg-background p-0.5">
                  <button
                    v-for="st in (['all', 'known', 'learning', 'ignored'] as const)"
                    :key="st"
                    type="button"
                    class="rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer"
                    :class="
                      exportState === st
                        ? 'bg-lift-strong text-ink font-medium shadow-sm'
                        : 'text-ink-muted hover:text-ink'
                    "
                    @click="exportState = st"
                  >
                    {{ st === 'all' ? t('vocabulary.export.all') : t(`vocabulary.counts.${st}`) }}
                  </button>
                </fieldset>
              </div>
            </div>

            <div class="nd-settings-item">
              <div class="nd-settings-row">
                <div class="min-w-0 flex-1">
                  <p class="nd-settings-row-title">{{ t('vocabulary.export.jsonTitle') }}</p>
                  <p class="nd-settings-row-desc">{{ t('vocabulary.export.jsonDesc') }}</p>
                </div>
                <button
                  type="button"
                  :disabled="!hasProfile"
                  class="nd-btn shrink-0"
                  @click="downloadExport('json')"
                >
                  <UiBaseIcon :path="mdiDownloadOutline" size="16" />
                  {{ t('vocabulary.export.downloadJson') }}
                </button>
              </div>
            </div>

            <div class="nd-settings-item">
              <div class="nd-settings-row">
                <div class="min-w-0 flex-1">
                  <p class="nd-settings-row-title">{{ t('vocabulary.export.txtTitle') }}</p>
                  <p class="nd-settings-row-desc">{{ t('vocabulary.export.txtDesc') }}</p>
                </div>
                <button
                  type="button"
                  :disabled="!hasProfile"
                  class="nd-btn shrink-0"
                  @click="downloadExport('txt')"
                >
                  <UiBaseIcon :path="mdiDownloadOutline" size="16" />
                  {{ t('vocabulary.export.downloadTxt') }}
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- Danger Zone (clearly separated) -->
        <section v-if="hasProfile" class="nd-settings-section">
          <h2 class="nd-settings-section-label">{{ t('vocabulary.reset.dangerZone') }}</h2>
          <div class="nd-settings-group">
            <div class="nd-settings-item">
              <div class="nd-settings-row">
                <div class="min-w-0 flex-1">
                  <p class="nd-settings-row-title">{{ t('vocabulary.reset.title') }}</p>
                  <p class="nd-settings-row-desc">{{ t('vocabulary.reset.desc') }}</p>
                </div>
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
    </template>
  </div>
</template>
