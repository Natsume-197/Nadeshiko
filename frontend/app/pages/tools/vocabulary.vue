<script setup lang="ts">
import {
  mdiAlertCircleOutline,
  mdiArrowLeft,
  mdiArrowRight,
  mdiSchoolOutline,
  mdiTrayArrowDown,
  mdiBookOpenPageVariantOutline,
  mdiChartBar,
  mdiCheck,
  mdiClose,
  mdiCloudUploadOutline,
  mdiConnection,
  mdiContentCopy,
  mdiCreationOutline,
  mdiDeleteOutline,
  mdiDownloadOutline,
  mdiFileDocumentOutline,
  mdiKeyOutline,
  mdiLayersOutline,
  mdiMagnify,
  mdiPlaylistCheck,
  mdiPlus,
  mdiRefresh,
  mdiSync,
  mdiTuneVariant,
  mdiUnfoldMoreHorizontal,
} from '@mdi/js';
import { authIntentStorage } from '~/utils/authAnalytics';
import { SMART_SEARCH_NUDGE_KEY, readFeatureNudge, smartSearchAlreadyUsed } from '~/utils/featureNudges';
import { decodeSearchQuery } from '~/utils/routes';
import { ankiSearchReturn, mediaSetupReturn, vocabularyTitleContext } from '~/utils/ankiSearchReturn';
import type { AnkiProfile } from '~/stores/anki';
import VocabularyPreferences from '~/components/user/VocabularyPreferences.vue';
import AdminUiBadge from '~/components/admin/ui/Badge.vue';
import AdminUiEmpty from '~/components/admin/ui/Empty.vue';
import SearchDropdownContainer from '~/components/search/dropdown/DropdownContainer.vue';
import {
  useVocabulary,
  type DeletedDeckKnown,
  type VocabStateName,
  type WordSetItem,
  type WordStateInfo,
} from '~/composables/useVocabulary';
import type { AnkiCardsQuery } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { knowledgeOf, START_LEVELS, type StartAnswer } from '@brigadasos/nadeshiko-shared/startLevels';
import { ankiSearch, readAnkiSearch } from '~/utils/ankiSearch';
import { standingOf } from '~/utils/wordMenu';
import { vocabularyDoorOf } from '~/utils/vocabularyDoor';
import {
  lowMatchPercent,
  pickWordField,
  PREFERRED_READING_FIELDS,
  PREFERRED_WORD_FIELDS,
  sampleFieldNames,
} from '~/utils/ankiVocabField';

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const {
  overview,
  wordSets,
  unmatched,
  loading,
  working,
  ankiProgress,
  setComprehensionFilter,
  hasProfile,
  loadOverview,
  loadWordSets,
  loadUnmatched,
  setBootstrapRank,
  setLevel,
  subscribeWordSet,
  wordChanges,
  wordStates,
  loadWordStates,
  markWordsBulk,
  importJitenFile,
  importTextList,
  importJpdb,
  importWaniKani,
  importFromAnkiConnect,
  saveAlias,
  dismissNonWordUnmatched,
  clearSource,
  forgetDeletedDeck,
  resetAll,
} = useVocabulary();

type MainTab = 'words' | 'sets' | 'sources' | 'preferences';
type ImportSource = null | 'anki' | 'jpdb' | 'wanikani' | 'frequency' | 'jiten' | 'text';

const route = useRoute();
const router = useRouter();
const fromSearch = route.query.from === 'smart_search';
// Which way people come in, now that My vocabulary is no longer under Tools. Once per visit: the door then leaves the
// address, so that a shared link or a bookmark does not count it again.
onMounted(() => {
  const via = vocabularyDoorOf(route.query.via, typeof router.options.history.state.back === 'string');
  const from = typeof route.query.from === 'string' ? route.query.from : null;
  usePostHog()?.capture('vocabulary_opened', { via, from });
  if (route.query.via !== undefined) void router.replace({ query: { ...route.query, via: undefined }, hash: route.hash });
});
const setupStep = ref<'choose' | 'level' | 'import'>('choose');
const setupComplete = ref(false);
const searchOrigin = ref(localePath('/search'));
const searchTerm = computed(() => {
  const url = new URL(searchOrigin.value, 'https://nadeshiko.co');
  const term = url.pathname.match(/\/search\/([^/]+)\/?$/)?.[1];
  return term ? decodeSearchQuery(term) : url.searchParams.get('query') ?? '';
});
const showSearchSetup = computed(() => fromSearch && !setupComplete.value && activeTab.value === 'words');
function chooseSetup(step: 'level' | 'import') {
  banner.value = null;
  setupStep.value = step;
  usePostHog()?.capture('smart_search_setup_path_selected', { path: step });
}

const returnMedia = ref<ReturnType<typeof mediaSetupReturn>>(null);
function tabFor(value:unknown): MainTab {
  return value === 'preferences' || value === 'sets' || value === 'sources' ? value : 'words';
}
const activeTab = ref<MainTab>(tabFor(route.query.tab));
watch(() => route.query.tab, (tab) => {
  activeTab.value = tabFor(tab);
});
const activeImport = ref<ImportSource>(null);
const skippedOnboarding = ref(false);
/** These apps keep the reader's reviews too, and only /srs/import brings them. */
type AppWithReviews = 'anki' | 'jpdb' | 'jiten';
const banner = ref<{
  kind: 'ok' | 'err';
  text: string;
  offerSearch?: boolean;
  setupDone?: boolean;
  reviewsFrom?: AppWithReviews;
  undo?: () => Promise<void>;
} | null>(null);
const appWithReviews = computed(() => (['anki', 'jpdb', 'jiten'] as const).find((app) => app === activeImport.value));
const bringReviewsPath = (app: AppWithReviews) => localePath(`/srs/import?from=${app}`);
const highlightSearchReturn = computed(
  () => fromSearch && hasProfile.value && banner.value?.setupDone && banner.value.kind === 'ok' && overview.value?.quota?.remaining !== 0,
);

// Modals
const showAddModal = ref(false);
const addModalTab = ref<'lookup' | 'import'>('lookup');
const showExportModal = ref(false);

/** They said, here or in the welcome, that they start from nothing: they are not asked again. */
const isFromZero = computed(() => overview.value?.frequencyBootstrapRank === 0);
const isSettled = computed(() => hasProfile.value || isFromZero.value || skippedOnboarding.value);
// Show the focused first-time onboarding whenever the user has 0 words and hasn't said or skipped it.
const showOnboarding = computed(() => activeTab.value === 'words' && Boolean(overview.value) && !isSettled.value);


const studyingCount = computed(() => {
  const counts = overview.value?.counts;
  return counts ? (counts.young ?? 0) + counts.learning + (counts.new ?? 0) : 0;
});
const totalWordsCount = computed(() => {
  const counts = overview.value?.counts;
  return counts ? counts.known + studyingCount.value + (counts.suspended ?? 0) + counts.ignored : 0;
});

const totalUnmatched = computed(() =>
  Object.values(overview.value?.unmatchedByReason ?? {}).reduce((sum, n) => sum + n, 0),
);

function formatSourceLabel(source: string, label?: string | null): string {
  if (label) return label;
  const map: Record<string, string> = {
    manual: t('vocabulary.sources.manual'),
    nadeshiko: t('study.title'),
    anki: 'Anki',
    jiten: 'Jiten',
    text: t('vocabulary.sources.text'),
    export: t('vocabulary.sources.export'),
    frequency: t('vocabulary.sources.frequency'),
    word_set: t('vocabulary.wordSets.title'),
    jpdb: 'JPDB',
    wanikani: 'WaniKani',
  };
  return map[source] ?? source;
}

const subscribedWordSets = computed(() => wordSets.value.filter((ws) => ws.subscriptionState !== null));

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
// TAB: SOURCES (AnkiConnect, Frequency, Jiten JSON, Text/TSV)
// ============================================================
const bootstrapSlider = ref(0);

/** What they can say that they know. A search has nothing to go by for somebody who starts from nothing. */
const LEVELS: readonly StartAnswer[] = ['zero', ...START_LEVELS.map(({ id }) => id)];
const rankOf = (level: StartAnswer) => knowledgeOf(level).rank;
const levelName = (level: StartAnswer) => t(level === 'zero' ? 'welcome.zero' : `vocabulary.presets.${level}.title`);
const levelAbout = (level: StartAnswer) => t(level === 'zero' ? 'welcome.zeroHint' : `vocabulary.presets.${level}.desc`);
const namesOf = (sets: readonly WordSetItem[]) =>
  new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(sets.map(({ name }) => name));

async function showImportedWords(matched = 1) {
  activeImport.value = null;
  if (fromSearch) {
    setupComplete.value = matched > 0 && hasProfile.value;
    if (!setupComplete.value) return;
  }
  if (activeTab.value === 'words') void loadMyWords();
  else {
    activeTab.value = 'words';
    // Let the tab watcher clear the previous banner before setting the new summary.
    await nextTick();
  }
}

function backToMedia() {
  const target = returnMedia.value;
  if (!target) return;
  usePostHog()?.capture('vocabulary_import_return_clicked', { source: target.source });
  void navigateTo(target.path);
}

/** A lower level takes away the lists past it, so it says which ones before it does. */
async function chooseLevel(level: StartAnswer) {
  const { past } = knowledgeOf(level);
  const sets = wordSets.value.length > 0 ? wordSets.value : await loadWordSets();
  const leaving = sets.filter(({ slug, subscriptionState }) => past.includes(slug) && subscriptionState === 'known');
  if (leaving.length === 0) return applyLevel(level);
  pendingConfirm.value = {
    title: t('vocabulary.presets.lowerTitle', { level: levelName(level) }),
    description: t('vocabulary.presets.lowerDesc', { sets: namesOf(leaving) }),
    confirmLabel: t('vocabulary.presets.lowerButton'),
    onConfirm: () => applyLevel(level),
  };
}

async function applyLevel(level: StartAnswer) {
  banner.value = null;
  if (!(await setLevel(level))) return;
  const rank = rankOf(level);
  bootstrapSlider.value = rank;
  await showImportedWords();
  banner.value = {
    kind: 'ok',
    setupDone: true,
    text: rank > 0 ? t('vocabulary.presets.applied', { n: formatNumber(rank) }) : t('vocabulary.presets.zeroApplied'),
  };
}

async function applyCustomSlider() {
  banner.value = null;
  // To start from nothing is an answer, and it stays while they add no words.
  if (!(await setBootstrapRank(bootstrapSlider.value || (isFromZero.value ? 0 : null)))) return;
  void loadMyWords();
  banner.value = {
    kind: 'ok',
    setupDone: bootstrapSlider.value > 0,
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
    await showImportedWords(res.matched);
    banner.value = {
      kind: 'ok',
      setupDone: res.matched > 0,
      reviewsFrom: res.matched > 0 ? 'jiten' : undefined,
      text: t('vocabulary.importSummaryJiten', { matched: formatNumber(res.matched) }),
    };
  }
  input.value = '';
}

// Text / Anki .txt / CSV import
const textImportContent = ref('');
const textImportState = ref<'known' | 'ignored'>('known');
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
    await showImportedWords(res.matched);
    banner.value = {
      kind: 'ok',
      setupDone: res.matched > 0,
      text: t('vocabulary.importSummaryText', {
        matched: formatNumber(res.matched),
        unmatched: formatNumber(res.unmatched + res.ambiguous),
      }),
    };
    textImportContent.value = '';
  }
}

// JPDB import state
const jpdbApiKey = ref('');
const jpdbReviewsFile = ref<File | null>(null);

function onJpdbFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  jpdbReviewsFile.value = input.files?.[0] ?? null;
}

async function runJpdbImport() {
  if (!jpdbApiKey.value.trim() && !jpdbReviewsFile.value) return;
  banner.value = null;
  const res = await importJpdb({
    apiKey: jpdbApiKey.value.trim() || undefined,
    reviewsFile: jpdbReviewsFile.value,
  });
  if (res) {
    jpdbApiKey.value = '';
    jpdbReviewsFile.value = null;
    await showImportedWords(res.matched);
    banner.value = {
      kind: 'ok',
      setupDone: res.matched > 0,
      reviewsFrom: res.matched > 0 ? 'jpdb' : undefined,
      text: t('vocabulary.importSummaryJpdb', {
        matched: formatNumber(res.matched),
        unmatched: formatNumber(res.unmatched + res.ambiguous),
      }),
    };
  }
}

// WaniKani import state
const wanikaniApiKey = ref('');
const wanikaniMinKnownStage = ref(5);
const wanikaniIncludeLearning = ref(true);

async function runWaniKaniImport() {
  if (!wanikaniApiKey.value.trim()) return;
  banner.value = null;
  const res = await importWaniKani({
    apiKey: wanikaniApiKey.value.trim(),
    minKnownStage: wanikaniMinKnownStage.value,
    includeLearning: wanikaniIncludeLearning.value,
  });
  if (res) {
    wanikaniApiKey.value = '';
    await showImportedWords(res.matched);
    banner.value = {
      kind: 'ok',
      setupDone: res.matched > 0,
      text: t('vocabulary.importSummaryWaniKani', {
        matched: formatNumber(res.matched),
        unmatched: formatNumber(res.unmatched + res.ambiguous),
      }),
    };
  }
}

// Guided AnkiConnect state
const requestedFromExport = useState('anki-import-requested', () => '');
const returnSearch = ref('');
function tryImportedVocabulary() {
  if (fromSearch) {
    if (!banner.value?.setupDone || !hasProfile.value) return;
    usePostHog()?.capture('vocabulary_import_search_clicked', { source: 'smart_search', path: setupStep.value });
    if (overview.value?.quota?.remaining !== 0) setComprehensionFilter(1, 'exact');
    void navigateTo(searchOrigin.value);
    return;
  }
  if (!banner.value?.offerSearch) return;
  banner.value.offerSearch = false;
  usePostHog()?.capture('vocabulary_import_search_clicked', { source: returnSearch.value ? 'anki_export_nudge' : 'vocabulary' });
  setComprehensionFilter(1, 'exact');
  void navigateTo(returnSearch.value || localePath('/search'));
}
const anki = ankiStore();
const exportProfile = ref<AnkiProfile | null>(null);
const ankiServer = ref('http://127.0.0.1:8765');
/** `addon`: Anki is not open here, but ours told what it has. */
const ankiStatus = ref<'idle' | 'checking' | 'connected' | 'offline' | 'addon'>('idle');
const addon = useAnkiAddon();
/** Its words come here without cards; the decks themselves can be reviewed in Review. */
const newDeck = useNewDeck();
const addonCards = ref<AnkiCardsQuery | null>(null);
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
/** Match percentage of the last import when it matched so little that the word field is probably wrong. */
const ankiLowMatch = ref<number | null>(null);
/** Notes read to guess the word field, spread across the selection so every note type shows up. */
const ANKI_SAMPLE_SIZE = 30;

const buildAnkiQuery = () =>
  ankiSearch({
    decks: selectedDecks.value,
    type: selectedModel.value,
    written: ankiCustomQuery.value,
    withoutNew: ankiExcludeNew.value,
    withoutSuspended: ankiExcludeSuspended.value,
  });

// A changed selection or field is a new attempt: the warning was about the last one.
watch([ankiWordField, selectedDecks, ankiCustomQuery, selectedModel], () => {
  ankiLowMatch.value = null;
});

/** No deck, note type or query picked: the query would read every deck in the collection. */
const ankiSelectionEmpty = computed(
  () => !ankiCustomQuery.value.trim() && selectedDecks.value.length === 0 && !selectedModel.value,
);

function toggleDeck(name: string) {
  // The search they wrote would go before it.
  ankiCustomQuery.value = '';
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
  if (ankiSelectionEmpty.value) {
    ankiDeckCardCount.value = null;
    ankiSampleValues.value = [];
    return;
  }
  try {
    const cardIds = await ankiInvoke<number[]>('findCards', { query: buildAnkiQuery() });
    ankiDeckCardCount.value = cardIds.length;
    if (cardIds.length === 0) {
      ankiSampleValues.value = [];
      return;
    }
    const step = Math.max(1, Math.floor(cardIds.length / ANKI_SAMPLE_SIZE));
    const sampleIds = cardIds.filter((_, i) => i % step === 0).slice(0, ANKI_SAMPLE_SIZE);
    const sample = await ankiInvoke<Array<{ modelName: string; fields: Record<string, { value: string }> }>>(
      'cardsInfo',
      { cards: sampleIds },
    );
    const sampleFields = sample.map((c) => c.fields ?? {});
    if (sample.length > 0 && !selectedModel.value) {
      const fieldNames = sampleFieldNames(sampleFields);
      if (fieldNames.length > 0) {
        // The field they chose the last time is theirs, whatever the cards look like.
        const isChosen = ankiFields.value.length === 0 && overview.value?.ankiConfig?.word_field === ankiWordField.value;
        const fieldsChanged = !isChosen && fieldNames.join('\n') !== ankiFields.value.join('\n');
        ankiFields.value = fieldNames;
        if (fieldsChanged || !fieldNames.includes(ankiWordField.value)) {
          ankiWordField.value = pickWordField(fieldNames, sampleFields, PREFERRED_WORD_FIELDS);
        }
        if (ankiReadingField.value && !fieldNames.includes(ankiReadingField.value)) {
          ankiReadingField.value = PREFERRED_READING_FIELDS.find((f) => fieldNames.includes(f)) ?? '';
        }
      }
    }
    ankiSampleValues.value = sample
      .map((c) => (c.fields?.[ankiWordField.value]?.value ?? '').replace(/<[^>]+>/g, '').trim())
      .filter(Boolean)
      .slice(0, 5);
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
    selectedDecks.value = selectedDecks.value.filter((name) => deckNames.includes(name));
    const profile = exportProfile.value;
    exportProfile.value = null;
    if (profile?.deck && ankiDecks.value.some(d => d.name === profile.deck)) {
      selectedDecks.value = [profile.deck];
    }
    if (profile?.model && models.includes(profile.model)) {
      selectedModel.value = profile.model;
      await loadModelFields(profile.model, profile);
      return;
    }
    if (models.includes(selectedModel.value)) {
      ankiFields.value = await ankiInvoke<string[]>('modelFieldNames', { modelName: selectedModel.value });
    } else {
      selectedModel.value = '';
    }
    if (ankiSelectionEmpty.value && ankiDecks.value.length > 0) {
      selectedDecks.value = [ankiDecks.value[0]!.name];
    }
    await previewSelectedDeck();
  } catch {
    await addon.ensure();
    ankiStatus.value = addon.names.value ? 'addon' : 'offline';
  }
}

/** Their Anki brings the words of these cards the next time it opens, and every day from then on. */
async function saveAddonWords() {
  if (!addonCards.value) return;
  if (!(await addon.setWords({ ...addonCards.value, matureIntervalDays: ankiMatureDays.value }))) return;
  activeImport.value = null;
  banner.value = { kind: 'ok', text: t('ankiAddon.vocabulary.saved') };
  await loadOverview(true);
}

async function loadModelFields(modelName: string, profile?: AnkiProfile) {
  if (!modelName) {
    await previewSelectedDeck();
    return;
  }
  try {
    const fields = await ankiInvoke<string[]>('modelFieldNames', { modelName });
    ankiFields.value = fields;
    const cardIds = await ankiInvoke<number[]>('findCards', { query: `note:"${modelName}"` });
    const sample = await ankiInvoke<Array<{ fields: Record<string, { value: string }> }>>('cardsInfo', {
      cards: cardIds.slice(0, ANKI_SAMPLE_SIZE),
    });
    ankiWordField.value =
      pickWordField(
        fields,
        sample.map((c) => c.fields ?? {}),
        PREFERRED_WORD_FIELDS,
      ) || 'Expression';
    ankiReadingField.value = PREFERRED_READING_FIELDS.find((f) => fields.includes(f)) ?? '';
    const word = profile?.fields.find(f => ['{word}', '{word-dictionary}'].includes(f.value))?.key ?? profile?.key;
    const reading = profile?.fields.find(f => /^\{word-reading(-hiragana|-katakana)?\}$/.test(f.value))?.key;
    if (word && fields.includes(word)) ankiWordField.value = word;
    if (reading && fields.includes(reading)) ankiReadingField.value = reading;
  } catch {
    ankiFields.value = [];
  }
  await previewSelectedDeck();
}

async function runAnkiImport() {
  banner.value = null;
  ankiLowMatch.value = null;
  const res = await importFromAnkiConnect({
    discoverySource: fromSearch ? 'smart_search' : returnSearch.value ? 'anki_export_nudge' : returnMedia.value?.source,
    serverAddress: ankiServer.value,
    decksQuery: buildAnkiQuery(),
    wordField: ankiWordField.value,
    readingField: ankiReadingField.value || undefined,
    matureIntervalDays: ankiMatureDays.value,
  });
  if (res) {
    const lowMatch = lowMatchPercent(res);
    if (lowMatch !== null) {
      // Keep the modal open on the field picker: the word field is the usual cause.
      ankiLowMatch.value = lowMatch;
      return;
    }
    if (fromSearch || res.matched > 0) await showImportedWords(res.matched);
    banner.value =
      res.matched === 0 && res.ambiguous === 0 && res.unmatched === 0
        ? { kind: 'err', text: t('vocabulary.ankiDetect.noCardsFound') }
        : {
            kind: 'ok',
            setupDone: res.matched > 0,
            reviewsFrom: res.matched > 0 ? 'anki' : undefined,
            offerSearch: res.matched > 0 && !smartSearchAlreadyUsed(authIntentStorage(), overview.value?.quota)
              && !readFeatureNudge(authIntentStorage(), SMART_SEARCH_NUDGE_KEY)?.stopped,
            text: res.matched > 0 && !res.ambiguous && !res.unmatched
              ? t('featureNudge.importResult.matched', { n: formatNumber(res.matched) })
              : t('vocabulary.importSummaryAnki', {
                  matched: formatNumber(res.matched),
                  ambiguous: formatNumber(res.ambiguous),
                  unmatched: formatNumber(res.unmatched),
                }),
          };
  }
}

/** The cards they chose the last time. */
const savedAnkiCards = computed<AnkiCardsQuery | null>(() => {
  const saved = overview.value?.ankiConfig;
  if (!saved) return null;
  return { decksQuery: saved.decks_query ?? '', wordField: saved.word_field ?? '', readingField: saved.reading_field };
});

async function quickSyncAnki() {
  const cfg = overview.value?.ankiConfig;
  if (!cfg?.decks_query) {
    openImportSource('anki');
    return;
  }
  banner.value = null;
  await addon.ensure();
  if (addon.isLinked.value && !(await ankiInvoke('version').then(() => true, () => false))) {
    banner.value = { kind: 'ok', text: t('ankiAddon.vocabulary.sync') };
    return;
  }
  const res = await importFromAnkiConnect({
    serverAddress: ankiServer.value,
    decksQuery: cfg.decks_query,
    wordField: cfg.word_field ?? 'Expression',
    readingField: cfg.reading_field ?? undefined,
    matureIntervalDays: cfg.mature_interval_days ?? 21,
  });
  if (res) {
    if (activeTab.value === 'words') void loadMyWords();
    banner.value =
      res.matched === 0 && res.ambiguous === 0 && res.unmatched === 0
        ? { kind: 'err', text: t('vocabulary.ankiDetect.noCardsFound') }
        : {
            kind: 'ok',
            reviewsFrom: res.matched > 0 ? 'anki' : undefined,
            text: t('vocabulary.importSummaryAnki', {
              matched: formatNumber(res.matched),
              ambiguous: formatNumber(res.ambiguous),
              unmatched: formatNumber(res.unmatched),
            }),
          };
  }
}

function chooseSource(source: Exclude<ImportSource, null>) {
  if (source !== 'anki') return openImportSource(source);
  showAddModal.value = false;
  newDeck.value = { way: 'anki' };
}

function openAnkiWords() {
  if (route.hash !== '#anki-words') return;
  openImportSource('anki');
  void router.replace({ query: route.query, hash: '' });
}
watch(() => route.hash, openAnkiWords);

function openImportSource(source: Exclude<ImportSource, null>) {
  banner.value = null;
  showAddModal.value = false;
  if (!showSearchSetup.value) activeTab.value = 'sources';
  activeImport.value = source;
  if (source === 'anki' && ankiStatus.value === 'idle') {
    void detectAnki();
  }
}

function jumpToWordSets() {
  skippedOnboarding.value = true;
  activeImport.value = null;
  activeTab.value = 'sets';
}

function ankiStatusText(count: number): string {
  if (lastAnkiSyncLabel.value) return lastAnkiSyncLabel.value;
  if (count > 0) return t('vocabulary.sourcesTable.statusActive');
  // They have chosen their decks, and the add-on has not been back for them.
  if (addon.isLinked.value && savedAnkiCards.value?.decksQuery) return t('ankiAddon.never');
  return t('vocabulary.sourcesTable.statusInactive');
}

const importTiles = computed(() => {
  const ankiCount = overview.value?.sources.find((s) => s.source === 'anki')?.count ?? 0;
  const jpdbCount = overview.value?.sources.find((s) => s.source === 'jpdb')?.count ?? 0;
  const wkCount = overview.value?.sources.find((s) => s.source === 'wanikani')?.count ?? 0;
  const freqRank = overview.value?.frequencyBootstrapRank ?? 0;
  const jitenCount = overview.value?.sources.find((s) => s.source === 'jiten')?.count ?? 0;
  const textCount = overview.value?.sources.find((s) => s.source === 'text')?.count ?? 0;

  return [
    {
      key: 'anki' as const,
      title: addon.isLinked.value ? 'Anki' : 'AnkiConnect',
      desc: t(addon.isLinked.value ? 'ankiAddon.wordsAbout' : 'vocabulary.tiles.ankiDesc'),
      active: ankiCount > 0 || Boolean(lastAnkiSyncLabel.value),
      statusText: ankiStatusText(ankiCount),
      countLabel: ankiCount > 0 ? formatNumber(ankiCount) : '—',
      icon: mdiSync,
    },
    {
      key: 'jpdb' as const,
      title: 'JPDB',
      desc: t('vocabulary.tiles.jpdbDesc'),
      active: jpdbCount > 0,
      statusText: jpdbCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: jpdbCount > 0 ? formatNumber(jpdbCount) : '—',
      icon: mdiKeyOutline,
    },
    {
      key: 'wanikani' as const,
      title: 'WaniKani',
      desc: t('vocabulary.tiles.wanikaniDesc'),
      active: wkCount > 0,
      statusText: wkCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: wkCount > 0 ? formatNumber(wkCount) : '—',
      icon: mdiKeyOutline,
    },
    {
      key: 'frequency' as const,
      title: t('vocabulary.options.frequencyTitle'),
      desc: t('vocabulary.tiles.frequencyDesc'),
      active: freqRank > 0,
      statusText: isFromZero.value
        ? t('welcome.zero')
        : freqRank > 0
          ? t('vocabulary.sourcesTable.statusActive')
          : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: freqRank > 0 ? `Top ${formatNumber(freqRank)}` : '—',
      icon: mdiChartBar,
    },
    {
      key: 'jiten' as const,
      title: t('vocabulary.tiles.jitenTitle'),
      desc: t('vocabulary.tiles.jitenDesc'),
      active: jitenCount > 0,
      statusText: jitenCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: jitenCount > 0 ? formatNumber(jitenCount) : '—',
      icon: mdiCloudUploadOutline,
    },
    {
      key: 'text' as const,
      title: t('vocabulary.tiles.textTitle'),
      desc: t('vocabulary.tiles.textDesc'),
      active: textCount > 0,
      statusText: textCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: textCount > 0 ? formatNumber(textCount) : '—',
      icon: mdiFileDocumentOutline,
    },
  ];
});

const activeImportTile = computed(() => importTiles.value.find((tile) => tile.key === activeImport.value) ?? null);

// ============================================================
// TAB: WORD SETS (Grouped into JLPT / Frequency / Categories)
// ============================================================
const LOANWORDS = 'english-loanwords';
const RECOMMENDED_BASE_SLUGS = ['expressions', 'jlpt-n5', LOANWORDS];
// An import usually leaves out the words learned before that app; each one counts as new in every sentence.
const APPS_WITH_WORDS = ['anki', 'jpdb', 'wanikani', 'jiten', 'text'];
const COMMON_WORDS_HINT_KEY = 'nadeshiko.vocabulary.commonWordsHintDismissed';
const COMMON_WORDS_SUGGESTED_RANK = 2000;
const commonWordsHintDismissed = ref(false);
onMounted(() => {
  commonWordsHintDismissed.value = localStorage.getItem(COMMON_WORDS_HINT_KEY) === '1';
  void addon.ensure();
});
const showCommonWordsHint = computed(() => {
  const common = overview.value?.commonWords;
  // Whoever only studies here is learning those words, and their deck would lose them.
  const hasBrought = overview.value?.sources.some(({ source, count }) => APPS_WITH_WORDS.includes(source) && count > 0);
  return (
    hasBrought &&
    !commonWordsHintDismissed.value &&
    overview.value?.frequencyBootstrapRank === null &&
    Boolean(common && common.total > 0 && common.known / common.total < 0.5)
  );
});
function dismissCommonWordsHint(): void {
  commonWordsHintDismissed.value = true;
  localStorage.setItem(COMMON_WORDS_HINT_KEY, '1');
}

async function markCommonWords() {
  banner.value = null;
  if (!(await setBootstrapRank(COMMON_WORDS_SUGGESTED_RANK))) return;
  bootstrapSlider.value = COMMON_WORDS_SUGGESTED_RANK;
  void loadMyWords();
  banner.value = {
    kind: 'ok',
    setupDone: true,
    text: t('vocabulary.presets.applied', { n: formatNumber(COMMON_WORDS_SUGGESTED_RANK) }),
    undo: async () => {
      if (!(await setBootstrapRank(null))) return;
      bootstrapSlider.value = 0;
      banner.value = null;
      void loadMyWords();
    },
  };
}

/** Those that they are likely to know: not what their decks teach, and only words from English for a beginner. */
const missingRecommendedSets = computed(() =>
  wordSets.value.filter(
    ({ slug, subscriptionState, learning }) =>
      RECOMMENDED_BASE_SLUGS.includes(slug) &&
      subscriptionState === null &&
      !learning &&
      (slug === LOANWORDS || !isFromZero.value),
  ),
);

async function activateRecommendedBaseSets() {
  banner.value = null;
  for (const ws of missingRecommendedSets.value) {
    await subscribeWordSet(ws.id, 'known');
  }
  banner.value = { kind: 'ok', setupDone: true, text: t('vocabulary.recommendedSets.applied') };
}

type WordSetGroupKey = 'all' | 'jlpt' | 'frequency' | 'categories';
const activeWordSetGroup = ref<WordSetGroupKey>('all');

function wordSetCategoryKey(ws: WordSetItem): Exclude<WordSetGroupKey, 'all'> {
  if (ws.slug.startsWith('jlpt-')) return 'jlpt';
  if (/^(starter|core|kaishi)-/.test(ws.slug)) return 'frequency';
  return 'categories';
}

const wordSetGroups = computed(() => {
  const jlpt: WordSetItem[] = [];
  const frequency: WordSetItem[] = [];
  const categories: WordSetItem[] = [];

  for (const ws of wordSets.value) {
    const key = wordSetCategoryKey(ws);
    if (key === 'jlpt') jlpt.push(ws);
    else if (key === 'frequency') frequency.push(ws);
    else categories.push(ws);
  }

  return [
    { key: 'jlpt' as const, title: t('vocabulary.wordSets.groups.jlpt'), items: jlpt },
    { key: 'frequency' as const, title: t('vocabulary.wordSets.groups.frequency'), items: frequency },
    { key: 'categories' as const, title: t('vocabulary.wordSets.groups.categories'), items: categories },
  ].filter((g) => g.items.length > 0);
});

const filteredWordSets = computed(() => {
  if (activeWordSetGroup.value === 'all') return wordSets.value;
  return wordSets.value.filter((ws) => wordSetCategoryKey(ws) === activeWordSetGroup.value);
});

const WORD_SET_PAGE_SIZE = 25;
const inspectedSetId = ref<number | null>(null);
const inspectedWords = ref<
  Array<{
    wordId: number;
    headword: string;
    reading: string | null;
    gloss: string;
    rank: number | null;
    jlpt: string | null;
    state: VocabStateName;
  }>
>([]);
const inspectedTotal = ref(0);
const inspectedPage = ref(1);
const inspectedQuery = ref('');
const inspectingLoading = ref(false);

const inspectedSet = computed(() => wordSets.value.find((ws) => ws.id === inspectedSetId.value) ?? null);

function closeWordSetModal() {
  inspectedSetId.value = null;
  inspectedWords.value = [];
  inspectedTotal.value = 0;
  inspectedPage.value = 1;
  inspectedQuery.value = '';
}

async function fetchWordSetPage(setId: number, page: number) {
  inspectingLoading.value = true;
  try {
    const offset = (page - 1) * WORD_SET_PAGE_SIZE;
    const params = new URLSearchParams({
      limit: String(WORD_SET_PAGE_SIZE),
      offset: String(offset),
    });
    if (inspectedQuery.value.trim()) {
      params.set('q', inspectedQuery.value.trim());
    }
    const res = await $fetch<{
      total: number;
      words: Array<{
        wordId: number;
        headword: string;
        reading: string | null;
        gloss: string;
        rank: number | null;
        jlpt: string | null;
        state: VocabStateName;
      }>;
    }>(`/v1/user/vocabulary/word-sets/${setId}/words?${params}`);
    await loadWordStates(res.words.map((w) => w.wordId));
    inspectedWords.value = res.words;
    inspectedTotal.value = res.total;
    inspectedPage.value = page;
  } finally {
    inspectingLoading.value = false;
  }
}

async function openWordSetModal(setId: number) {
  inspectedSetId.value = setId;
  inspectedWords.value = [];
  inspectedTotal.value = 0;
  inspectedPage.value = 1;
  inspectedQuery.value = '';
  await fetchWordSetPage(setId, 1);
}

function goToWordSetPage(page: number) {
  if (!inspectedSetId.value || inspectingLoading.value) return;
  void fetchWordSetPage(inspectedSetId.value, page);
}

/** A word of a Word Set or of the search for one, as the menu of its state needs it: how it stands and where it is
 * studied, once that is known, and else what the list itself said. */
function withState(w: { wordId: number; headword: string; reading: string | null; state: VocabStateName }) {
  const known = wordStates.value[w.wordId] ?? { state: w.state, manual: false };
  return { ...known, wordId: w.wordId, headword: w.headword, reading: w.reading };
}

let wordSetSearchTimer: ReturnType<typeof setTimeout> | null = null;
watch(inspectedQuery, () => {
  if (!inspectedSetId.value) return;
  if (wordSetSearchTimer) clearTimeout(wordSetSearchTimer);
  wordSetSearchTimer = setTimeout(() => {
    if (inspectedSetId.value) void fetchWordSetPage(inspectedSetId.value, 1);
  }, 240);
});

const hasDismissableNonWords = computed(() => {
  const byReason = overview.value?.unmatchedByReason ?? {};
  return (byReason.non_word ?? 0) + (byReason.sentence ?? 0) + (byReason.empty ?? 0) > 0;
});

async function handleDismissNonWords() {
  const count = await dismissNonWordUnmatched();
  if (count > 0) {
    banner.value = { kind: 'ok', text: t('vocabulary.review.dismissedSummary', { n: formatNumber(count) }) };
  }
  if (totalUnmatched.value === 0) showReviewQueue.value = false;
}

const pendingConfirm = ref<{
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
} | null>(null);

async function executePendingConfirm() {
  const action = pendingConfirm.value;
  pendingConfirm.value = null;
  if (action) await action.onConfirm();
}

function confirmClearSource(
  source: 'anki' | 'jpdb' | 'wanikani' | 'jiten' | 'text' | 'frequency' | 'manual',
  label: string,
) {
  pendingConfirm.value = {
    title: t('vocabulary.sourcesTable.clearSource'),
    description: t('vocabulary.sourcesTable.confirmClear', { source: label }),
    confirmLabel: t('vocabulary.sourcesTable.clearSource'),
    onConfirm: async () => {
      banner.value = null;
      const ok = await clearSource(source);
      if (ok) {
        if (source === 'frequency') bootstrapSlider.value = 0;
        if (activeTab.value === 'words') void loadMyWords();
        banner.value = { kind: 'ok', text: t('vocabulary.sourcesTable.clearedSummary', { source: label }) };
      }
    },
  };
}

const deletedDecks = computed(() => overview.value?.deletedDecks ?? []);

function confirmForgetDeletedDeck(deck: DeletedDeckKnown) {
  pendingConfirm.value = {
    title: t('vocabulary.deletedDecks.confirmTitle', { name: deck.name }),
    description: t('vocabulary.deletedDecks.confirmDesc', { count: formatNumber(deck.words) }),
    confirmLabel: t('vocabulary.deletedDecks.forget'),
    onConfirm: async () => {
      banner.value = null;
      const ok = await forgetDeletedDeck(deck.id);
      if (ok) {
        if (activeTab.value === 'words') void loadMyWords();
        banner.value = { kind: 'ok', text: t('vocabulary.deletedDecks.forgotSummary', { name: deck.name }) };
      }
    },
  };
}

function jumpToManualWords() {
  browseSource.value = 'manual';
  browseState.value = 'all';
  activeTab.value = 'words';
}

// ============================================================
// TAB: MY WORDS (Nexus Table, Inline Popovers, Bulk, Pagination)
// ============================================================
interface WordSourceContributor {
  source: string;
  state: VocabStateName;
  label?: string;
  wordSetSlug?: string;
}

interface UserVocabWord extends Omit<WordStateInfo, 'state' | 'manual'> {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
  rank: number | null;
  jlpt: string | null;
  state: VocabStateName;
  lapses?: number;
  isLeech?: boolean;
  cardCount?: number;
  suspendedCount?: number;
  source: string;
  sourceLabel?: string | null;
  sources?: WordSourceContributor[];
}

/** Where the state of a word comes from, the one that decides first. */
const sourcesOf = ({ sources, source, sourceLabel, state }: UserVocabWord): WordSourceContributor[] =>
  sources?.length ? sources : [{ source, label: sourceLabel ?? undefined, state }];

const PAGE_SIZE = 20;
/** The lists for export. */
const LISTS = ['all', 'known', 'studying', 'ignored'] as const;
const BROWSE_STATES = [
  'all',
  'known',
  'mature',
  'mastered',
  'young',
  'learning',
  'new',
  'suspended',
  'ignored',
  'studying',
  'leeches',
] as const;
type BrowseState = (typeof BROWSE_STATES)[number];
const exportLists = computed(() =>
  LISTS.map((value) => ({
    value,
    label: value === 'all' ? t('vocabulary.export.all') : t(`vocabulary.counts.${value}`),
  })),
);
const exportFiles = computed(() =>
  (
    [
      ['json', 'Json'],
      ['txt', 'Txt'],
    ] as const
  ).map(([type, name]) => ({
    type,
    name: t(`vocabulary.export.${type}Title`),
    about: t(`vocabulary.export.${type}Desc`),
    action: t(`vocabulary.export.download${name}`),
  })),
);
type WordList = (typeof LISTS)[number];
const rawQueryState = typeof route.query.state === 'string' ? route.query.state : '';
const initialBrowseState = (BROWSE_STATES as readonly string[]).includes(rawQueryState)
  ? (rawQueryState as BrowseState)
  : 'all';
const browseState = ref<BrowseState>(initialBrowseState);
const browseSource = ref<string>('all');
const browseQuery = ref(typeof route.query.q === 'string' ? route.query.q : '');
watch(() => route.query.q, q => {
  browseQuery.value = typeof q === 'string' ? q : '';
  activeTab.value = 'words';
});
function handleStudioAction() {
  if (route.query.add !== '1') return;
  addModalTab.value = 'lookup';
  showAddModal.value = true;
  void router.replace({query:{...route.query,add:undefined},hash:route.hash});
}
watch(() => route.query.add,handleStudioAction);
const browseSort = ref<'default' | 'word:asc' | 'word:desc' | 'meaning:asc' | 'meaning:desc'>('default');
const currentPage = ref(1);

/** The unified 7 states, matching Learn's colours and counts. */
const states = computed(() => {
  const counts = overview.value?.counts;
  const mature = counts?.mature ?? 0;
  const mastered = counts?.mastered ?? Math.max(0, (counts?.known ?? 0) - mature);
  return [
    { value: 'all' as const, label: t('vocabulary.wordsTable.allWords'), count: totalWordsCount.value },
    { value: 'mature' as const, label: t('vocabulary.counts.mature'), count: mature, colour: 'var(--study-mature)' },
    { value: 'mastered' as const, label: t('vocabulary.counts.mastered'), count: mastered, colour: 'var(--study-known)' },
    { value: 'young' as const, label: t('vocabulary.counts.young'), count: counts?.young ?? 0, colour: 'var(--study-young)' },
    { value: 'learning' as const, label: t('vocabulary.counts.learning'), count: counts?.learning ?? 0, colour: 'var(--study-learn)' },
    { value: 'new' as const, label: t('vocabulary.counts.new'), count: counts?.new ?? 0, colour: 'var(--study-new)' },
    { value: 'suspended' as const, label: t('vocabulary.counts.suspended'), count: counts?.suspended ?? 0, colour: 'var(--ink-faint)' },
    { value: 'ignored' as const, label: t('vocabulary.counts.ignored'), count: counts?.ignored ?? 0, colour: 'var(--ink-faint)' },
    ...((counts?.leeches ?? 0) > 0 || browseState.value === 'leeches'
      ? [{ value: 'leeches' as const, label: t('vocabulary.wordsTable.leeches'), count: counts?.leeches ?? 0, colour: 'var(--study-learn)' }]
      : []),
  ];
});
const sources = computed(() => [
  { value: 'all', label: t('vocabulary.browse.allSources') },
  { value: 'manual', label: t('vocabulary.sources.manual') },
  { value: 'nadeshiko', label: t('study.title') },
  { value: 'anki', label: 'Anki' },
  { value: 'jpdb', label: 'JPDB' },
  { value: 'wanikani', label: 'WaniKani' },
  { value: 'jiten', label: 'Jiten' },
  { value: 'text', label: t('vocabulary.sources.text') },
  { value: 'frequency', label: t('vocabulary.sources.frequency') },
  { value: 'word_set', label: t('vocabulary.wordSets.title') },
  ...subscribedWordSets.value.map(({ slug, name }) => ({ value: `word_set:${slug}`, label: `↳ ${name}` })),
]);
const orders = computed(() => [
  { value: 'default' as const, label: t('vocabulary.wordsTable.sortDefault') },
  { value: 'word:asc' as const, label: t('vocabulary.wordsTable.sortWordAsc') },
  { value: 'word:desc' as const, label: t('vocabulary.wordsTable.sortWordDesc') },
  { value: 'meaning:asc' as const, label: t('vocabulary.wordsTable.sortMeaningAsc') },
  { value: 'meaning:desc' as const, label: t('vocabulary.wordsTable.sortMeaningDesc') },
]);
const rangeOf = (page: number, size: number, shown: number, total: number) =>
  t('study.cards.range', {
    from: formatNumber((page - 1) * size + 1),
    to: formatNumber((page - 1) * size + shown),
    total: formatNumber(total),
  });
/** What the words of a Word Set count as. */
const subscriptions = computed(() => [
  { value: 'off' as const, label: t('vocabulary.wordSets.off') },
  { value: 'known' as const, label: t('vocabulary.counts.known') },
  { value: 'ignored' as const, label: t('vocabulary.counts.ignored') },
]);
const addWays = computed(() => [
  { value: 'lookup' as const, label: t('vocabulary.addModal.lookupTab') },
  { value: 'import' as const, label: t('vocabulary.addModal.importTab') },
]);
function openTab(tab: typeof activeTab.value) {
  activeTab.value = tab;
  activeImport.value = null;
}
function setInspected(state: 'off' | 'known' | 'ignored') {
  if (inspectedSet.value) void subscribeWordSet(inspectedSet.value.id, state === 'off' ? null : state);
}

const myWords = ref<UserVocabWord[]>([]);
const myWordsTotal = ref(0);
const myWordsLoading = ref(false);
const myWordsAsked = ref(false);
/** Until they come, nobody can say that there are none. */
const myWordsAwaited = computed(
  () =>
    myWords.value.length === 0 &&
    (myWordsLoading.value || !overview.value || (hasProfile.value && !myWordsAsked.value)),
);
const showReviewQueue = ref(false);

// Selection for bulk actions
const selectedWordIds = ref<number[]>([]);
const allPageSelected = computed(
  () => myWords.value.length > 0 && myWords.value.every((w) => selectedWordIds.value.includes(w.wordId)),
);
const somePageSelected = computed(
  () => myWords.value.some((w) => selectedWordIds.value.includes(w.wordId)) && !allPageSelected.value,
);

function toggleSelectAllPage() {
  if (allPageSelected.value) {
    const pageSet = new Set(myWords.value.map((w) => w.wordId));
    selectedWordIds.value = selectedWordIds.value.filter((id) => !pageSet.has(id));
  } else {
    const merged = new Set(selectedWordIds.value);
    for (const w of myWords.value) merged.add(w.wordId);
    selectedWordIds.value = [...merged];
  }
}

function toggleSelectRow(wordId: number) {
  if (selectedWordIds.value.includes(wordId)) {
    selectedWordIds.value = selectedWordIds.value.filter((id) => id !== wordId);
  } else {
    selectedWordIds.value = [...selectedWordIds.value, wordId];
  }
}

const totalPages = computed(() => Math.max(1, Math.ceil(myWordsTotal.value / PAGE_SIZE)));

async function loadMyWords() {
  myWordsLoading.value = true;
  myWordsAsked.value = true;
  try {
    const offset = (currentPage.value - 1) * PAGE_SIZE;
    const [sortField, sortDir] = browseSort.value === 'default' ? ['default', 'asc'] : browseSort.value.split(':');
    const params = new URLSearchParams({
      state: browseState.value,
      source: browseSource.value,
      sort: sortField ?? 'default',
      dir: sortDir ?? 'asc',
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    if (browseQuery.value.trim()) {
      params.set('q', browseQuery.value.trim());
    }
    const res = await $fetch<{ total: number; words: UserVocabWord[] }>(`/v1/user/vocabulary/words?${params}`);
    myWords.value = res.words;
    myWordsTotal.value = res.total;
  } catch {
    myWords.value = [];
    myWordsTotal.value = 0;
  } finally {
    myWordsLoading.value = false;
  }
}

function toggleColumnSort(col: 'word' | 'meaning') {
  if (browseSort.value === `${col}:asc`) browseSort.value = `${col}:desc`;
  else if (browseSort.value === `${col}:desc`) browseSort.value = 'default';
  else browseSort.value = `${col}:asc`;
}

async function applyBulkState(state: 'known' | 'ignored' | 'unknown') {
  if (selectedWordIds.value.length === 0) return;
  if (await markWordsBulk(selectedWordIds.value, state, 'vocabulary-bulk')) selectedWordIds.value = [];
}

// Also when what was done here is undone.
watch(wordChanges, () => {
  if (activeTab.value === 'words') void loadMyWords();
  if (showAddModal.value && wordSearchResults.value.length > 0) void runWordSearch();
});

function goToPage(page: number) {
  const clamped = Math.min(totalPages.value, Math.max(1, page));
  if (clamped === currentPage.value) return;
  currentPage.value = clamped;
  void loadMyWords();
}

let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
watch(browseQuery, () => {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    currentPage.value = 1;
    selectedWordIds.value = [];
    if (activeTab.value === 'words') void loadMyWords();
  }, 240);
});

watch([browseState, browseSource, browseSort], () => {
  currentPage.value = 1;
  selectedWordIds.value = [];
  if (activeTab.value === 'words') void loadMyWords();
});

watch(activeTab, (tab) => {
  if (tab !== tabFor(route.query.tab)) {
    void router.replace({
      query: { ...route.query, tab: tab === 'words' ? undefined : tab },
      hash: route.hash,
    });
  }
  banner.value = null;
  if (tab === 'words' && hasProfile.value) {
    void loadMyWords();
  }
});

// ============================================================
// ADD WORDS MODAL: Quick Lookup & Mark
// ============================================================
const wordSearchQuery = ref('');
const wordSearchResults = ref<
  Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; state: VocabStateName }>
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
      words: typeof wordSearchResults.value;
    }>(`/v1/user/vocabulary/search?q=${encodeURIComponent(q)}`);
    await loadWordStates(res.words.map((w) => w.wordId));
    wordSearchResults.value = res.words;
  } finally {
    wordSearching.value = false;
  }
}

let addModalSearchTimer: ReturnType<typeof setTimeout> | null = null;
watch(wordSearchQuery, (val) => {
  if (addModalSearchTimer) clearTimeout(addModalSearchTimer);
  if (!val.trim()) {
    wordSearchResults.value = [];
    wordSearchAttempted.value = false;
    return;
  }
  addModalSearchTimer = setTimeout(() => {
    void runWordSearch();
  }, 240);
});


// ============================================================
// EXPORT MODAL & RESET
// ============================================================
const exportState = ref<WordList>('all');

function downloadExport(format: 'json' | 'txt') {
  if (!import.meta.client) return;
  const params = new URLSearchParams({ format, state: exportState.value });
  window.location.href = `/v1/user/vocabulary/export?${params.toString()}`;
}

function confirmReset() {
  const studied = overview.value?.sources.some((s) => s.source === 'nadeshiko');
  pendingConfirm.value = {
    title: t('vocabulary.reset.title'),
    description: [t('vocabulary.confirmReset'), studied && t('vocabulary.reset.studyStays')].filter(Boolean).join(' '),
    confirmLabel: t('vocabulary.reset.button'),
    onConfirm: async () => {
      await resetAll();
      bootstrapSlider.value = 0;
      selectedWordIds.value = [];
      activeImport.value = null;
      skippedOnboarding.value = false;
      activeTab.value = 'words';
      banner.value = null;
      currentPage.value = 1;
    },
  };
}

onMounted(async () => {
  if (fromSearch) {
    const previous = router.options.history.state.back;
    if (typeof previous === 'string') {
      searchOrigin.value = ankiSearchReturn({ path: previous.split(/[?#]/)[0] ?? '', fullPath: previous }, localePath('/search'));
    }
  }
  if (route.query.from === 'media') {
    const context = vocabularyTitleContext();
    returnMedia.value = mediaSetupReturn(router.options.history.state.back, context.value);
    context.value = null;
  }
  const data = await loadOverview(true);
  if (!data?.enabled) {
    await navigateTo(localePath('/user/settings'), { replace: true });
    return;
  }
  handleStudioAction();
  if (requestedFromExport.value && route.query.from === 'anki_export_nudge') {
    returnSearch.value = requestedFromExport.value;
    requestedFromExport.value = '';
    if (!data.ankiConfig) {
      exportProfile.value = anki.activeProfile;
      ankiServer.value = exportProfile.value?.serverAddress || ankiServer.value;
      openImportSource('anki');
    }
  }
  const lists = Promise.all([loadWordSets(), loadUnmatched()]);
  if (data) {
    bootstrapSlider.value = data.frequencyBootstrapRank ?? 0;
    if (data.ankiConfig) {
      const chosen = readAnkiSearch(data.ankiConfig.decks_query ?? '');
      ankiCustomQuery.value = chosen.written;
      selectedDecks.value = chosen.decks;
      selectedModel.value = chosen.type;
      ankiExcludeNew.value = chosen.withoutNew;
      ankiExcludeSuspended.value = chosen.withoutSuspended;
      ankiWordField.value = data.ankiConfig.word_field ?? 'Expression';
      ankiReadingField.value = data.ankiConfig.reading_field ?? '';
      ankiMatureDays.value = data.ankiConfig.mature_interval_days ?? 21;
    }
    openAnkiWords();
    await lists;
    if (hasProfile.value) {
      await loadMyWords();
    }
  }
});
</script>

<template>
  <div>
    <!-- ============================================================ -->
    <!-- PAGE HEADER (Title + Global Export / Add words actions)      -->
    <!-- ============================================================ -->
    <header v-if="!showSearchSetup" class="vocabulary-head">
      <h1>
        {{ t('navbar.buttons.myVocabulary') }} <span class="nd-beta ms-1">Beta</span>
      </h1>

      <button v-if="showOnboarding" type="button" class="nd-btn nd-study-btn" @click="activeTab = 'preferences'">
        <UiBaseIcon :path="mdiTuneVariant" size="15" />
        {{ t('mining.menu.preferences') }}
      </button>
      <div v-else-if="activeTab !== 'preferences' && isSettled" class="flex shrink-0 items-center gap-2">
        <button
          type="button"
          :disabled="!hasProfile"
          class="nd-btn nd-study-btn"
          :aria-label="t('vocabulary.header.export')"
          @click="showExportModal = true"
        >
          <UiBaseIcon :path="mdiDownloadOutline" w="w-[18px]" h="h-[18px]" :size="18" />
          <span class="vocabulary-head__text">{{ t('vocabulary.header.export') }}</span>
        </button>
        <button
          type="button"
          :class="highlightSearchReturn ? 'nd-btn nd-study-btn' : 'nd-btn-accent'"
          :aria-label="t('vocabulary.header.addWords')"
          @click="
            addModalTab = 'lookup';
            showAddModal = true;
          "
        >
          <UiBaseIcon :path="mdiPlus" w="w-[18px]" h="h-[18px]" :size="18" />
          <span class="vocabulary-head__text">{{ t('vocabulary.header.addWords') }}</span>
        </button>
      </div>
    </header>

    <!-- ============================================================ -->
    <!-- FIRST-TIME ONBOARDING (when 0 words & no import panel open)  -->
    <!-- ============================================================ -->
    <section v-if="showSearchSetup" class="mx-auto max-w-3xl" data-testid="search-personalization">
      <NuxtLink v-if="setupStep === 'choose'" :to="searchOrigin" class="mb-6 inline-flex items-center gap-2 text-sm text-ink-muted hover:text-ink">
        <UiBaseIcon :path="mdiArrowLeft" size="16" />{{ t('searchSetup.back') }}
        <bdi v-if="searchTerm" class="max-w-48 truncate font-medium text-ink">{{ searchTerm }}</bdi>
      </NuxtLink>
      <button v-else type="button" class="mb-6 inline-flex items-center gap-2 text-sm text-ink-muted hover:text-ink" @click="setupStep = 'choose'; banner = null">
        <UiBaseIcon :path="mdiArrowLeft" size="16" />{{ t('searchSetup.heading') }}
      </button>
      <h1 class="text-balance text-2xl font-semibold tracking-tight text-ink">{{ setupStep === 'choose' ? t('searchSetup.heading') : setupStep === 'level' ? t('searchSetup.level') : t('searchSetup.import') }}</h1>
      <p v-if="banner" role="status" class="mt-3 text-sm text-ink-muted">{{ banner.text }}</p>
      <template v-if="setupStep === 'choose'">
        <p class="mt-1 text-sm text-ink-muted">{{ t('searchSetup.intro') }}</p>
        <div class="mt-6 grid gap-4 sm:grid-cols-2">
          <button v-for="option in (['level','import'] as const)" :key="option" :data-testid="`setup-${option}`"
            type="button" class="flex flex-col items-start nd-study-box p-5 text-start hover:bg-surface-hover"
            @click="chooseSetup(option)">
            <span class="mb-4 grid size-10 place-items-center rounded-lg border border-hairline bg-surface-lift text-ink">
              <UiBaseIcon :path="option === 'level' ? mdiSchoolOutline : mdiTrayArrowDown" size="22" />
            </span>
            <span class="text-base font-semibold text-ink">{{ option === 'level' ? t('searchSetup.level') : t('searchSetup.import') }}</span>
            <span class="mt-1 mb-5 flex-1 text-sm text-ink-muted">{{ option === 'level' ? t('searchSetup.levelDesc') : t('searchSetup.importDesc') }}</span>
            <span class="inline-flex items-center gap-1.5 text-sm font-semibold text-brand">
              {{ option === 'level' ? t('searchSetup.chooseLevel') : t('searchSetup.chooseSource') }}
              <UiBaseIcon :path="mdiArrowRight" size="16" />
            </span>
          </button>
        </div>
        <p class="mt-4 text-sm text-ink-muted">{{ t('searchSetup.saved') }}</p>
      </template>
      <div v-else-if="setupStep === 'level'" class="mt-5 grid gap-3 sm:grid-cols-2">
        <button v-for="{ id, rank } in START_LEVELS" :key="id" type="button" :disabled="working || loading"
          :data-testid="`setup-${id}`" class="nd-study-box p-4 text-start hover:bg-surface-hover disabled:opacity-50"
          @click="chooseLevel(id)">
          <span class="flex items-center justify-between gap-2 font-semibold text-ink">
            {{ levelName(id) }}
            <span class="text-xs font-normal text-ink-muted">~{{ formatNumber(rank) }}</span>
          </span>
          <span class="mt-1 block text-sm text-ink-muted">{{ levelAbout(id) }}</span>
        </button>
      </div>
      <div v-else class="mt-5 grid gap-3">
        <button v-for="tile in importTiles.filter(item => item.key !== 'frequency')" :key="tile.key"
          type="button" :data-testid="`setup-source-${tile.key}`" class="flex items-center gap-3 nd-study-box p-4 text-start hover:bg-surface-hover"
          @click="openImportSource(tile.key)">
          <UiBaseIcon :path="tile.icon" size="19" />
          <span class="flex-1 text-sm font-semibold text-ink">{{ tile.title }}</span>
          <UiBaseIcon :path="mdiArrowRight" size="16" />
        </button>
      </div>
    </section>
    <template v-else-if="showOnboarding">
      <section class="mb-6">
        <p class="text-pretty text-sm sm:text-[15px] text-ink-muted leading-relaxed max-w-2xl">
          {{ t('vocabulary.onboarding.subtitle') }}
        </p>

        <div class="mt-4 flex flex-wrap gap-x-5 gap-y-2">
          <span class="inline-flex items-center gap-1.5 text-[13px] text-ink-muted">
            <span class="size-1.5 rounded-full bg-emerald-400" />
            {{ t('vocabulary.onboarding.benefitCoverage') }}
          </span>
          <span class="inline-flex items-center gap-1.5 text-[13px] text-ink-muted">
            <span class="size-1.5 rounded-full bg-sky-400" />
            {{ t('vocabulary.onboarding.benefitBadges') }}
          </span>
          <span class="inline-flex items-center gap-1.5 text-[13px] text-ink-muted">
            <span class="size-1.5 rounded-full bg-brand-solid" />
            {{ t('vocabulary.onboarding.benefitSearch') }}
          </span>
        </div>
      </section>

      <!-- Path 1: Primary Featured Option — AnkiConnect -->
      <section class="nd-settings-section">
        <div class="nd-study-box">
          <div class="nd-settings-item p-5 sm:p-6">
            <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex items-start gap-3.5 min-w-0">
                <div class="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line-subtle bg-surface-lift text-ink-muted">
                  <UiBaseIcon :path="mdiSync" size="22" />
                </div>
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="text-balance text-base font-semibold text-ink">{{ t('vocabulary.onboarding.ankiTitle') }}</h2>
                    <AdminUiBadge tone="neutral">
                      {{ t('vocabulary.tiles.recommended') }}
                    </AdminUiBadge>
                  </div>
                  <p class="mt-1 text-pretty text-xs sm:text-sm leading-relaxed text-ink-muted max-w-xl">
                    {{ t('vocabulary.onboarding.ankiDesc') }}
                  </p>
                </div>
              </div>
              <button
                type="button"
                class="nd-btn-accent shrink-0"
                @click="route.query.from === 'media' ? openImportSource('anki') : chooseSource('anki')"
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
        <div class="nd-study-box">
          <div class="nd-settings-item p-5 sm:p-6">
            <div class="flex items-start gap-3.5 mb-4">
              <div class="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line-subtle bg-surface-lift text-ink-muted">
                <UiBaseIcon :path="mdiCreationOutline" size="22" />
              </div>
              <div class="min-w-0">
                <h2 class="text-balance text-base font-semibold text-ink">{{ t('vocabulary.onboarding.quickTitle') }}</h2>
                <p class="mt-0.5 text-pretty text-xs sm:text-sm leading-relaxed text-ink-muted">
                  {{ t('vocabulary.onboarding.quickDesc') }}
                </p>
              </div>
            </div>

            <div class="grid gap-2.5 sm:grid-cols-2">
              <button
                v-for="level in LEVELS"
                :key="level"
                type="button"
                :disabled="working || loading"
                :data-testid="`level-${level}`"
                :class="{ 'sm:col-span-2': level === 'zero' }"
                class="group flex flex-col justify-between rounded-xl border border-line-subtle bg-background p-4 text-left transition-colors hover:border-hairline hover:bg-lift disabled:opacity-50 cursor-pointer"
                @click="chooseLevel(level)"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-semibold text-ink group-hover:text-brand transition-colors">
                    {{ levelName(level) }}
                  </span>
                  <span v-if="rankOf(level) > 0" class="text-xs text-ink-faint tabular-nums">~{{ formatNumber(rankOf(level)) }}</span>
                </div>
                <p class="mt-1 text-xs text-ink-muted leading-relaxed">
                  {{ levelAbout(level) }}
                </p>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Path 3: Migrating from Jiten / Text / Word Sets -->
      <section class="nd-settings-section">
        <div class="nd-study-box">
          <div class="nd-settings-item">
            <div class="nd-settings-row">
              <div class="min-w-0">
                <p class="nd-settings-row-title">{{ t('vocabulary.onboarding.otherTitle') }}</p>
                <p class="nd-settings-row-desc">{{ t('vocabulary.onboarding.otherDesc') }}</p>
              </div>
              <div class="flex flex-wrap items-center gap-2 shrink-0">
                <button type="button" class="nd-btn nd-study-btn" @click="openImportSource('jpdb')">
                  <UiBaseIcon :path="mdiKeyOutline" size="15" />
                  JPDB
                </button>
                <button type="button" class="nd-btn nd-study-btn" @click="openImportSource('wanikani')">
                  <UiBaseIcon :path="mdiKeyOutline" size="15" />
                  WaniKani
                </button>
                <button type="button" class="nd-btn nd-study-btn" @click="openImportSource('jiten')">
                  <UiBaseIcon :path="mdiCloudUploadOutline" size="15" />
                  Jiten JSON
                </button>
                <button type="button" class="nd-btn nd-study-btn" @click="openImportSource('text')">
                  <UiBaseIcon :path="mdiFileDocumentOutline" size="15" />
                  .txt / CSV
                </button>
                <button type="button" class="nd-btn nd-study-btn" @click="jumpToWordSets()">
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
    <!-- ACTIVE NEXUS WORKSPACE (Overview / My Words / Word Sets / Sources) -->
    <!-- ============================================================ -->
    <template v-else>
      <!-- Status banner -->
      <div v-if="banner?.setupDone && banner.kind === 'ok'" role="status" data-testid="vocabulary-setup-success"
        class="mb-4 flex items-start gap-3 nd-study-box px-4 py-3"
        :class="{ 'sm:items-center': highlightSearchReturn }">
        <span class="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15" style="color: light-dark(#2e7d63,#52b788)">
          <UiBaseIcon :path="mdiCheck" :size="15" w="w-4" h="h-4" />
        </span>
        <div class="flex min-w-0 flex-1 flex-wrap justify-between gap-x-5 text-sm" :class="highlightSearchReturn ? 'items-center gap-y-3' : 'items-baseline gap-y-1.5'">
          <span class="text-ink">{{ banner.text }}</span>
          <button v-if="returnMedia && hasProfile" type="button" data-testid="return-to-media"
            class="inline-flex min-w-0 max-w-full items-center gap-1.5 text-start font-medium text-brand hover:underline" @click="backToMedia">
            <span class="min-w-0 [overflow-wrap:anywhere]">{{ returnMedia.source === 'episode'
              ? t('featureNudge.importResult.episode', { n: returnMedia.episode, title: returnMedia.title })
              : returnMedia.source === 'media' ? t('featureNudge.importResult.media', { title: returnMedia.title }) : t('featureNudge.importResult.catalog') }}</span>
            <UiBaseIcon :path="mdiArrowRight" :size="16" w="w-4" h="h-4" class="shrink-0" />
          </button>
          <button v-else-if="fromSearch && hasProfile" type="button" data-testid="try-search-setup"
            :class="highlightSearchReturn ? 'nd-btn-accent h-auto min-h-9 w-full sm:w-auto' : 'inline-flex items-center gap-1.5 text-start font-medium text-brand hover:underline'"
            @click="tryImportedVocabulary">
            {{ overview?.quota?.remaining === 0 ? t('searchSetup.back') : t('searchSetup.try') }}
            <UiBaseIcon :path="mdiArrowRight" :size="16" w="w-4" h="h-4" />
          </button>
          <button v-else-if="banner.offerSearch && !returnMedia && !fromSearch" type="button" data-testid="try-imported-vocabulary"
            class="inline-flex items-center gap-1.5 text-start font-medium text-brand hover:underline" @click="tryImportedVocabulary">
            {{ t('featureNudge.importResult.search') }}
            <UiBaseIcon :path="mdiArrowRight" :size="16" w="w-4" h="h-4" class="shrink-0" />
          </button>
          <button v-if="banner.undo" type="button" data-testid="vocabulary-undo" :disabled="working"
            class="font-medium text-brand hover:underline" @click="banner.undo()">{{ t('study.review.undo') }}</button>
          <NuxtLink v-if="banner.reviewsFrom" :to="bringReviewsPath(banner.reviewsFrom)" data-testid="bring-reviews"
            class="inline-flex items-center gap-1.5 text-start font-medium text-brand hover:underline">
            {{ t('vocabulary.imports.bringReviews') }}
            <UiBaseIcon :path="mdiArrowRight" :size="16" w="w-4" h="h-4" class="shrink-0" />
          </NuxtLink>
        </div>
        <button type="button" class="-m-1 rounded p-1 text-ink-muted hover:bg-control-hover hover:text-ink"
          :aria-label="t('common.close')" @click="banner = null">
          <UiBaseIcon :path="mdiClose" :size="16" w="w-5" h="h-5" />
        </button>
      </div>
      <UiCallout
        v-else-if="banner"
        :variant="banner.kind === 'ok' ? 'tip' : 'danger'"
        dismissible
        :dismiss-label="t('common.close')"
        class="mb-4"
        @dismiss="banner = null"
      >
        <span class="block">{{ banner.text }}</span>
        <NuxtLink v-if="banner.reviewsFrom" :to="bringReviewsPath(banner.reviewsFrom)" class="font-medium underline" data-testid="bring-reviews">{{ t('vocabulary.imports.bringReviews') }}</NuxtLink>
      </UiCallout>

      <nav
        v-if="!overview || isSettled || activeTab !== 'words'"
        :aria-label="t('vocabulary.tabs.ariaLabel')"
        class="nd-study-tabs vocabulary-tabs"
      >
        <button type="button" :aria-pressed="activeTab === 'words'" @click="openTab('words')">{{ t('vocabulary.tabs.myWords') }}</button>
        <button type="button" :aria-pressed="activeTab === 'sets'" @click="openTab('sets')">{{ t('vocabulary.tabs.wordSets') }}<small v-if="overview && overview.counts.activeWordSets > 0">{{ overview.counts.activeWordSets }}</small></button>
        <button type="button" :aria-pressed="activeTab === 'sources'" @click="openTab('sources')">{{ t('vocabulary.tabs.sources') }}</button>
        <button type="button" :aria-pressed="activeTab === 'preferences'" @click="openTab('preferences')">{{ t('mining.menu.preferences') }}</button>
      </nav>

      <VocabularyPreferences v-if="activeTab === 'preferences'" />

      <!-- ============================================================ -->
      <!-- TAB 1: MY WORDS (Primary Nexus Table View)                   -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'words'">
        <section v-if="showCommonWordsHint" class="mb-4" data-testid="common-words-hint">
          <div class="nd-study-box vocabulary-hint">
            <div class="min-w-0">
              <p class="nd-settings-row-title">{{ t('vocabulary.commonWords.title') }}</p>
              <p class="nd-settings-row-desc">
                {{
                  t('vocabulary.commonWords.desc', {
                    known: formatNumber(overview?.commonWords?.known ?? 0),
                    total: formatNumber(overview?.commonWords?.total ?? 0),
                  })
                }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                :disabled="working"
                class="nd-btn nd-study-btn"
                @click="markCommonWords()"
              >
                {{ t('vocabulary.commonWords.button', { count: formatNumber(COMMON_WORDS_SUGGESTED_RANK) }) }}
              </button>
              <button
                type="button"
                class="nd-study-icon"
                :aria-label="t('vocabulary.commonWords.dismiss')"
                :title="t('vocabulary.commonWords.dismiss')"
                @click="dismissCommonWordsHint()"
              >
                <UiBaseIcon :path="mdiClose" size="15" />
              </button>
            </div>
          </div>
        </section>

        <VocabularyFilters
          v-model:query="browseQuery"
          v-model:state="browseState"
          v-model:source="browseSource"
          v-model:order="browseSort"
          :states="states"
          :sources="sources"
          :orders="orders"
        >
          <button v-if="totalUnmatched > 0" type="button" class="nd-study-state vocabulary-review" @click="showReviewQueue = true">
            <UiBaseIcon :path="mdiAlertCircleOutline" w="w-4" h="h-4" :size="16" />
            <span>{{ t('vocabulary.wordsTable.needsReview') }}</span>
            <small>{{ formatNumber(totalUnmatched) }}</small>
          </button>
        </VocabularyFilters>

        <section class="nd-study-box vocabulary-list">
          <!-- What can be done with the words that are picked. -->
          <div v-if="selectedWordIds.length > 0" class="vocabulary-picked">
            <span>{{ t('vocabulary.wordsTable.selectedCount', { n: formatNumber(selectedWordIds.length) }) }}</span>
            <button type="button" :disabled="working" class="nd-btn nd-study-btn" @click="applyBulkState('known')">{{ t('vocabulary.counts.mastered') }}</button>
            <button type="button" :disabled="working" class="nd-btn nd-study-btn" @click="applyBulkState('ignored')">{{ t('vocabulary.counts.ignored') }}</button>
            <button type="button" :disabled="working" class="nd-btn nd-study-btn" @click="applyBulkState('unknown')">{{ t('vocabulary.wordsTable.notKnown') }}</button>
            <button type="button" class="vocabulary-picked__clear" @click="selectedWordIds = []">{{ t('vocabulary.wordsTable.clearSelection') }}</button>
          </div>
          <table class="nd-study-table word-table">
            <thead>
              <tr>
                <th>
                  <StudyCardsTick :checked="allPageSelected" :some="somePageSelected" :label="t('tokenTooltip.pickSelectAll')" test-id="vocabulary-select-page" @pick="toggleSelectAllPage()" />
                </th>
                <th>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 hover:text-ink transition-colors cursor-pointer"
                    @click="toggleColumnSort('word')"
                  >
                    <span>{{ t('vocabulary.wordsTable.colWord') }}</span>
                    <UiBaseIcon :path="mdiUnfoldMoreHorizontal" :size="14" class="opacity-65" />
                  </button>
                </th>
                <th>
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 hover:text-ink transition-colors cursor-pointer"
                    @click="toggleColumnSort('meaning')"
                  >
                    <span>{{ t('vocabulary.wordsTable.colMeaning') }}</span>
                    <UiBaseIcon :path="mdiUnfoldMoreHorizontal" :size="14" class="opacity-65" />
                  </button>
                </th>
                <th>{{ t('vocabulary.wordsTable.colState') }}</th>
              </tr>
            </thead>

            <tbody v-if="myWordsAwaited" role="status">
              <tr v-for="n in 8" :key="n">
                <td />
                <td><span class="nd-study-bone w-20" /></td>
                <td><span class="nd-study-bone w-40" /></td>
                <td><span class="nd-study-bone w-32" /></td>
              </tr>
            </tbody>

            <tbody v-else-if="myWords.length === 0">
              <tr>
                <td colspan="4">
                  <div class="sticky left-0 max-w-[calc(100vw-2rem)]">
                    <AdminUiEmpty
                      :icon="mdiBookOpenPageVariantOutline"
                      :text="
                        browseQuery.trim() || browseSource !== 'all'
                          ? t('vocabulary.wordsTable.emptySearch')
                          : t('vocabulary.browse.empty')
                      "
                    />
                  </div>
                </td>
              </tr>
            </tbody>

            <tbody v-else class="transition-opacity duration-150" :class="{ 'opacity-55': myWordsLoading }">
              <tr
                v-for="w in myWords"
                :key="w.wordId"
                :class="{ 'is-active': selectedWordIds.includes(w.wordId) }"
              >
                <!-- Checkbox -->
                <td>
                  <StudyCardsTick :checked="selectedWordIds.includes(w.wordId)" :label="w.headword" test-id="vocabulary-select" @pick="toggleSelectRow(w.wordId)" />
                </td>

                <!-- It leads to where it is said. -->
                <td>
                  <div class="word-name">
                    <NuxtLink :to="localePath({ path: '/search', query: { q: w.headword } })" lang="ja">{{ w.headword }}</NuxtLink>
                    <small v-if="w.reading && w.reading !== w.headword" lang="ja">{{ w.reading }}</small>
                    <AdminUiBadge v-if="w.isLeech" tone="warning">
                      {{ (w.lapses ?? 0) > 0 ? t('vocabulary.wordsTable.lapsesCount', { n: w.lapses }) : t('vocabulary.wordsTable.leechBadge') }}
                    </AdminUiBadge>
                    <AdminUiBadge
                      v-if="(w.cardCount ?? 0) > 1 && (w.suspendedCount ?? 0) > 0 && (w.suspendedCount ?? 0) < (w.cardCount ?? 0)"
                      tone="neutral"
                    >
                      {{ t('vocabulary.wordsTable.partialSuspended', { suspended: w.suspendedCount, total: w.cardCount }) }}
                    </AdminUiBadge>
                  </div>
                </td>

                <!-- Meaning -->
                <td>
                  <span class="block truncate" :title="w.gloss || undefined">{{ w.gloss || '—' }}</span>
                </td>

                <!-- How it stands and where it is studied. Its menu says where the state comes from too. -->
                <td>
                  <StudyWordState :word="{ ...w, manual: w.source === 'manual' }" where="vocabulary-browse">
                    <div class="nd-menu-divider" />
                    <div class="space-y-1 px-2.5 pb-1.5 pt-0.5 text-xs">
                      <p class="text-ink-faint">{{ t('vocabulary.wordsTable.sourcesTooltipTitle') }}</p>
                      <p
                        v-for="(src, idx) in sourcesOf(w)"
                        :key="`${src.source}-${src.wordSetSlug ?? idx}`"
                        class="flex items-center justify-between gap-4"
                        :class="idx === 0 ? 'text-ink' : 'text-ink-muted'"
                      >
                        <span class="truncate">{{ formatSourceLabel(src.source, src.label) }}</span>
                        <span class="shrink-0 text-ink-faint">{{ t(`vocabulary.wordState.${standingOf(src.state)}`) }}</span>
                      </p>
                    </div>
                  </StudyWordState>
                </td>
              </tr>
            </tbody>
          </table>
          <StudyCardsFoot v-if="myWords.length > 0" :range="rangeOf(currentPage, PAGE_SIZE, myWords.length, myWordsTotal)" :page="currentPage" :pages="totalPages" @go="goToPage" />
        </section>
      </template>

      <!-- ============================================================ -->
      <!-- TAB 3: WORD SETS (Admin Table + Expandable Inspector)        -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'sets'">
        <section v-if="missingRecommendedSets.length > 0" class="mb-4">
          <div class="nd-study-box vocabulary-hint">
            <div class="min-w-0">
              <p class="nd-settings-row-title">{{ t('vocabulary.recommendedSets.title') }}</p>
              <p class="nd-settings-row-desc">{{ t('vocabulary.recommendedSets.desc', { sets: namesOf(missingRecommendedSets) }) }}</p>
            </div>
            <button
              type="button"
              :disabled="working"
              class="nd-btn nd-study-btn shrink-0"
              @click="activateRecommendedBaseSets()"
            >
              {{ t('vocabulary.recommendedSets.button') }}
            </button>
          </div>
        </section>

        <div class="vocabulary-groups">
          <button type="button" class="nd-study-state" :aria-pressed="activeWordSetGroup === 'all'" @click="activeWordSetGroup = 'all'">
            <span>{{ t('vocabulary.wordSets.all') }}</span>
            <small>{{ formatNumber(wordSets.length) }}</small>
          </button>
          <button v-for="group in wordSetGroups" :key="group.key" type="button" class="nd-study-state" :aria-pressed="activeWordSetGroup === group.key" @click="activeWordSetGroup = group.key">
            <span>{{ group.title }}</span>
            <small>{{ formatNumber(group.items.length) }}</small>
          </button>
        </div>

        <!-- Word Sets Admin Table -->
        <div class="nd-study-box vocabulary-list">
          <table class="nd-study-table source-table">
            <thead>
              <tr>
                <th class="min-w-[240px]">{{ t('vocabulary.wordSets.colSet') }}</th>
                <th class="w-40">{{ t('vocabulary.wordSets.colCategory') }}</th>
                <th class="w-28 text-right">{{ t('vocabulary.wordSets.colWords') }}</th>
                <th class="w-52 text-right">{{ t('vocabulary.wordSets.colStatus') }}</th>
              </tr>
            </thead>

            <tbody v-if="wordSets.length === 0">
              <tr>
                <td colspan="4">
                  <div class="sticky left-0 max-w-[calc(100vw-2rem)]">
                    <AdminUiEmpty :icon="mdiLayersOutline" :text="t('vocabulary.browse.empty')" />
                  </div>
                </td>
              </tr>
            </tbody>

            <tbody v-else>
              <tr
                v-for="ws in filteredWordSets"
                :key="ws.id"
                class="is-clickable"
                @click="openWordSetModal(ws.id)"
              >
                <td>
                  <button type="button" class="source-name" :title="t('vocabulary.wordSets.viewWords')" @click.stop="openWordSetModal(ws.id)">{{ ws.name }}</button>
                  <div v-if="ws.description" class="source-about line-clamp-1">
                    {{ ws.description }}
                  </div>
                </td>

                <td>
                  <span class="text-ink-muted">{{ t(`vocabulary.wordSets.groups.${wordSetCategoryKey(ws)}`) }}</span>
                </td>

                <td class="text-right tabular-nums text-ink-muted">
                  <span class="source-count-label">{{ t('vocabulary.wordSets.colWords') }} · </span>{{ formatNumber(ws.wordCount) }}
                </td>

                <!-- biome-ignore lint/a11y/useKeyWithClickEvents: keeps status buttons from opening the modal -->
                <td class="text-right" @click.stop>
                  <StudySegments small class="inline-flex" :model-value="ws.subscriptionState ?? 'off'" :options="subscriptions" :label="t('vocabulary.wordSets.colStatus')" :disabled="working" @update:model-value="subscribeWordSet(ws.id, $event === 'off' ? null : $event)" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <!-- ============================================================ -->
      <!-- TAB 3: SOURCES (Nexus Sources Table + Export + Reset)        -->
      <!-- ============================================================ -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'sources'">
        <!-- Inline Anki Sync Progress (when syncing via 1-click Sync) -->
        <div
          v-if="ankiProgress && activeImport !== 'anki'"
          class="mb-4 rounded-lg border border-line-subtle bg-surface-lift/40 px-4 py-3"
        >
          <div class="flex items-center justify-between gap-2 text-xs text-ink-muted">
            <span class="font-medium text-ink capitalize">AnkiConnect · {{ ankiProgress.phase }}</span>
            <span class="tabular-nums">
              {{ formatNumber(ankiProgress.done) }} / {{ formatNumber(ankiProgress.total) }}
            </span>
          </div>
          <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-background">
            <div
              class="h-full w-full origin-left bg-brand-solid transition-transform duration-200 ease-out"
              :style="{
                transform: `scaleX(${ankiProgress.total > 0 ? ankiProgress.done / ankiProgress.total : 0.15})`,
              }"
            />
          </div>
        </div>

        <!-- Connected sources -->
        <div class="nd-study-box vocabulary-list">
            <table class="nd-study-table source-table is-sources">
              <thead>
                <tr>
                  <th class="min-w-[260px]">{{ t('vocabulary.sourcesTable.colSource') }}</th>
                  <th class="w-40">{{ t('vocabulary.sourcesTable.colStatus') }}</th>
                  <th class="w-28 text-right">{{ t('vocabulary.sourcesTable.colWords') }}</th>
                  <th class="w-32 text-right" />
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="tile in importTiles"
                  :key="tile.key"
                  class="is-clickable"
                  @click="chooseSource(tile.key)"
                >
                  <td>
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
                        <UiBaseIcon :path="tile.icon" :size="16" />
                      </div>
                      <div class="min-w-0">
                        <div class="source-name">{{ tile.title }}</div>
                        <div class="source-about" :class="{ 'line-clamp-1': tile.key !== 'anki' }">
                          {{ tile.desc }}
                          <button
                            v-if="tile.key === 'anki'"
                            type="button"
                            class="font-medium text-ink underline decoration-ink-faint underline-offset-2 hover:text-brand"
                            data-testid="sources-anki-review"
                            @click.stop="chooseSource('anki')"
                          >{{ t('vocabulary.sourcesTable.reviewHere') }}</button>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="source-status" :class="{ 'is-on': tile.active }">
                      {{ tile.statusText }}
                    </span>
                  </td>
                  <td class="text-right tabular-nums text-ink-muted">
                    <span class="source-count-label">{{ t('vocabulary.sourcesTable.colWords') }} · </span>{{ tile.countLabel }}
                  </td>
                  <td class="text-right">
                    <div class="inline-flex items-center gap-1.5">
                      <button
                        v-if="tile.key === 'anki' && overview?.ankiConfig?.decks_query"
                        type="button"
                        :disabled="working"
                        class="nd-btn nd-study-btn !h-7 !px-2.5 text-xs"
                        @click.stop="quickSyncAnki()"
                      >
                        <UiBaseIcon :path="mdiRefresh" :size="14" :class="{ 'animate-spin': working && Boolean(ankiProgress) }" />
                        {{ t('vocabulary.sourcesTable.syncNow') }}
                      </button>
                      <button
                        v-if="tile.active"
                        type="button"
                        :disabled="working"
                        :title="t('vocabulary.sourcesTable.clearSource')"
                        :aria-label="t('vocabulary.sourcesTable.clearSource')"
                        class="nd-btn nd-study-btn !h-7 !px-2 text-xs text-ink-muted hover:text-red-400"
                        @click.stop="confirmClearSource(tile.key, tile.title)"
                      >
                        <UiBaseIcon :path="mdiDeleteOutline" :size="14" />
                      </button>
                      <button
                        type="button"
                        class="nd-btn nd-study-btn !h-7 !px-2.5 text-xs"
                        @click.stop="chooseSource(tile.key)"
                      >
                        {{ t('vocabulary.tiles.configure') }}
                      </button>
                    </div>
                  </td>
                </tr>

                <!-- Word Sets Nexus Row -->
                <tr class="is-clickable" @click="activeTab = 'sets'">
                  <td>
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
                        <UiBaseIcon :path="mdiLayersOutline" :size="16" />
                      </div>
                      <div class="min-w-0">
                        <div class="source-name">{{ t('vocabulary.wordSets.title') }}</div>
                        <div class="source-about line-clamp-1">
                          {{ t('vocabulary.sourcesTable.wordSetsDesc') }}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="source-status" :class="{ 'is-on': (overview?.counts.activeWordSets ?? 0) > 0 }">
                      {{
                        (overview?.counts.activeWordSets ?? 0) > 0
                          ? t('vocabulary.sourcesTable.activeSetsCount', { n: overview?.counts.activeWordSets ?? 0 })
                          : t('vocabulary.sourcesTable.statusInactive')
                      }}
                    </span>
                  </td>
                  <td class="text-right tabular-nums text-ink-muted">
                    <span class="source-count-label">{{ t('vocabulary.sourcesTable.colWords') }} · </span>{{ (overview?.counts.activeWordSets ?? 0) > 0 ? overview?.counts.activeWordSets : '—' }}
                  </td>
                  <td class="text-right">
                    <button
                      type="button"
                      class="nd-btn nd-study-btn !h-7 !px-2.5 text-xs"
                      @click.stop="activeTab = 'sets'"
                    >
                      {{ t('vocabulary.sourcesTable.manage') }}
                    </button>
                  </td>
                </tr>

                <!-- Manual Marks Nexus Row -->
                <tr class="is-clickable" @click="jumpToManualWords()">
                  <td>
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
                        <UiBaseIcon :path="mdiBookOpenPageVariantOutline" :size="16" />
                      </div>
                      <div class="min-w-0">
                        <div class="source-name">{{ t('vocabulary.sources.manual') }}</div>
                        <div class="source-about line-clamp-1">
                          {{ t('vocabulary.sourcesTable.manualDesc') }}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="source-status" :class="{ 'is-on': (overview?.counts.manualMarks ?? 0) > 0 }">
                      {{
                        (overview?.counts.manualMarks ?? 0) > 0
                          ? t('vocabulary.sourcesTable.statusActive')
                          : t('vocabulary.sourcesTable.statusInactive')
                      }}
                    </span>
                  </td>
                  <td class="text-right tabular-nums text-ink-muted">
                    <span class="source-count-label">{{ t('vocabulary.sourcesTable.colWords') }} · </span>{{ (overview?.counts.manualMarks ?? 0) > 0 ? formatNumber(overview?.counts.manualMarks ?? 0) : '—' }}
                  </td>
                  <td class="text-right">
                    <div class="inline-flex items-center gap-1.5">
                      <button
                        v-if="(overview?.counts.manualMarks ?? 0) > 0"
                        type="button"
                        :disabled="working"
                        :title="t('vocabulary.sourcesTable.clearSource')"
                        :aria-label="t('vocabulary.sourcesTable.clearSource')"
                        class="nd-btn nd-study-btn !h-7 !px-2 text-xs text-ink-muted hover:text-red-400"
                        @click.stop="confirmClearSource('manual', t('vocabulary.sources.manual'))"
                      >
                        <UiBaseIcon :path="mdiDeleteOutline" :size="14" />
                      </button>
                      <button
                        type="button"
                        class="nd-btn nd-study-btn !h-7 !px-2.5 text-xs"
                        @click.stop="jumpToManualWords()"
                      >
                        {{ t('vocabulary.sourcesTable.viewWords') }}
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <p class="mt-3 text-[13px] text-ink-muted leading-relaxed">
            {{ t('vocabulary.overview.nexusHint') }}
          </p>

          <StudyGroup
            v-if="deletedDecks.length > 0"
            page
            :title="t('vocabulary.deletedDecks.title')"
            class="mt-5"
            data-testid="vocabulary-deleted-decks"
          >
            <StudyLine
              v-for="deck in deletedDecks"
              :key="deck.id"
              :name="deck.name"
              :about="t('vocabulary.deletedDecks.wordsKept', { count: formatNumber(deck.words) })"
            >
              <button
                type="button"
                :disabled="working"
                :data-testid="`forget-deleted-deck-${deck.id}`"
                class="nd-btn nd-study-btn shrink-0 text-ink-muted hover:text-red-400"
                @click="confirmForgetDeletedDeck(deck)"
              >
                <UiBaseIcon :path="mdiDeleteOutline" size="15" />
                {{ t('vocabulary.deletedDecks.forget') }}
              </button>
            </StudyLine>
          </StudyGroup>

          <StudyGroup v-if="hasProfile" page :title="t('vocabulary.exportModal.title')" class="mt-5">
            <StudyLine class="export-lists" :name="t('vocabulary.export.filterLabel')" :about="t('vocabulary.export.filterDesc')">
              <StudySegments v-model="exportState" small :options="exportLists" :label="t('vocabulary.export.filterLabel')" />
            </StudyLine>
            <StudyLine :name="t('vocabulary.export.jsonTitle')" :about="t('vocabulary.export.jsonDesc')">
              <button type="button" class="nd-btn nd-study-btn shrink-0" @click="downloadExport('json')">
                <UiBaseIcon :path="mdiDownloadOutline" size="15" />
                {{ t('vocabulary.export.downloadJson') }}
              </button>
            </StudyLine>
            <StudyLine :name="t('vocabulary.export.txtTitle')" :about="t('vocabulary.export.txtDesc')">
              <button type="button" class="nd-btn nd-study-btn shrink-0" @click="downloadExport('txt')">
                <UiBaseIcon :path="mdiDownloadOutline" size="15" />
                {{ t('vocabulary.export.downloadTxt') }}
              </button>
            </StudyLine>
          </StudyGroup>

          <StudyGroup v-if="hasProfile" page :title="t('vocabulary.reset.dangerZone')" class="mt-5">
            <StudyLine :name="t('vocabulary.reset.title')" :about="t('vocabulary.reset.desc')">
              <button type="button" :disabled="working" class="nd-btn-danger shrink-0" @click="confirmReset()">
                <UiBaseIcon :path="mdiDeleteOutline" size="16" />
                {{ t('vocabulary.reset.button') }}
              </button>
            </StudyLine>
          </StudyGroup>
      </template>
    </template>

    <!-- ============================================================ -->
    <!-- MODAL: SOURCE CONFIGURATION (Anki / JPDB / WK / Freq / Jiten / Text) -->
    <!-- ============================================================ -->
    <StudyWindow :open="Boolean(activeImport)" :title="activeImportTile?.title ?? ''" @close="activeImport = null">
      <template v-if="activeImport === 'anki'" #side>
        <AdminUiBadge
          :tone="ankiStatus === 'connected' || ankiStatus === 'addon' ? 'success' : ankiStatus === 'offline' ? 'warning' : 'neutral'"
          dot
        >
          {{
            ankiStatus === 'connected'
              ? t('vocabulary.ankiDetect.connected')
              : ankiStatus === 'addon'
                ? t('ankiAddon.linked', { system: addon.newest.value?.about.system })
              : ankiStatus === 'offline'
                ? t('vocabulary.ankiDetect.offline')
                : t('vocabulary.ankiDetect.checking')
          }}
        </AdminUiBadge>
        <button type="button" class="nd-btn nd-study-btn" :title="t('vocabulary.ankiDetect.redetect')" @click="detectAnki()">
          <UiBaseIcon :path="mdiConnection" :size="14" />
          <span class="max-sm:sr-only">{{ t('vocabulary.ankiDetect.redetect') }}</span>
        </button>
      </template>
      <template v-if="activeImportTile">
        <div class="space-y-4">
          <p class="break-words text-sm text-ink-muted">
            <template v-if="activeImport !== 'anki'">{{ activeImportTile.desc }}</template>
            <template v-else>{{ t(ankiStatus === 'addon' ? 'ankiAddon.title' : 'vocabulary.imports.readOnly') }}</template>
          </p>
          <p v-if="appWithReviews" class="text-sm text-ink" data-testid="words-only">
            {{ t('vocabulary.imports.wordsOnly') }}
            <NuxtLink :to="bringReviewsPath(appWithReviews)" class="inline-block py-1 font-medium text-brand underline">{{ t('vocabulary.imports.bringReviews') }}</NuxtLink>
          </p>
          <!-- ANKICONNECT -->
          <template v-if="activeImport === 'anki'">
            <!-- Offline CORS & Setup Guide -->
            <div v-if="ankiStatus === 'offline'" class="space-y-3">
              <p class="text-sm font-medium text-ink">{{ t('vocabulary.ankiDetect.setupTitle') }}</p>
              <ol class="space-y-1.5 text-xs text-ink-muted list-decimal list-inside leading-relaxed">
                <li>{{ t('vocabulary.ankiDetect.step1') }}</li>
                <li>{{ t('vocabulary.ankiDetect.step2') }}</li>
                <li>{{ t('vocabulary.ankiDetect.step3') }}</li>
              </ol>
              <div class="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-surface-lift/40 px-3 py-2">
                <code class="text-xs text-ink select-all truncate">"{{ currentOrigin }}"</code>
                <button type="button" class="nd-btn nd-study-btn !h-7 !px-2.5 text-xs shrink-0" @click="copyOrigin()">
                  <UiBaseIcon :path="copiedOrigin ? mdiCheck : mdiContentCopy" :size="14" />
                  {{ copiedOrigin ? t('vocabulary.ankiDetect.copied') : t('vocabulary.ankiDetect.copy') }}
                </button>
              </div>
            </div>

            <!-- Checking state -->
            <div v-else-if="ankiStatus === 'checking'" class="py-8 text-center text-xs text-ink-muted">
              {{ t('vocabulary.ankiDetect.checking') }}
            </div>

            <!-- Not open here, but known by our add-on -->
            <template v-else-if="ankiStatus === 'addon' && addon.names.value">
              <p class="text-sm leading-relaxed text-ink-muted">{{ t('ankiAddon.vocabulary.about', { system: addon.newest.value?.about.system }) }}</p>
              <UserAnkiAddonCards
                v-model="addonCards"
                for-words
                :names="addon.names.value"
                :saved="savedAnkiCards"
                :profile="anki.activeProfile"
              />
              <label class="flex max-w-48 flex-col gap-1 text-[13px] text-ink-muted">
                {{ t('vocabulary.imports.matureDays') }}
                <input v-model.number="ankiMatureDays" type="number" min="1" max="365" class="nd-input !h-9 !text-sm" />
              </label>
            </template>

            <!-- Connected Deck & Field Picker -->
            <template v-else-if="ankiStatus === 'connected'">
              <div>
                <div class="mb-2 flex items-center justify-between gap-2">
                  <span class="text-xs font-medium text-ink">{{ t('vocabulary.ankiDetect.pickDeck') }}</span>
                  <button
                    type="button"
                    class="text-xs font-medium text-brand hover:underline cursor-pointer"
                    @click="
                      ankiCustomQuery = '';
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

                <div class="max-h-48 overflow-y-auto rounded-lg border border-line-subtle bg-surface-lift/25 divide-y divide-line-subtle">
                  <label
                    v-for="d in ankiDecks"
                    :key="d.name"
                    class="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-surface-hover transition-colors"
                  >
                    <span class="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        :checked="selectedDecks.includes(d.name)"
                        class="size-3.5 accent-brand shrink-0 cursor-pointer"
                        @change="toggleDeck(d.name)"
                      />
                      <span class="truncate text-ink font-medium">{{ d.name }}</span>
                    </span>
                    <span class="shrink-0 text-xs text-ink-muted tabular-nums">{{ formatNumber(d.count) }}</span>
                  </label>
                </div>

                <div class="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-muted">
                  <label class="inline-flex cursor-pointer items-center gap-2 hover:text-ink">
                    <input
                      v-model="ankiExcludeNew"
                      type="checkbox"
                      class="size-3.5 accent-brand"
                      @change="previewSelectedDeck()"
                    />
                    <span>{{ t('vocabulary.ankiDetect.excludeNew') }}</span>
                  </label>
                  <label class="inline-flex cursor-pointer items-center gap-2 hover:text-ink">
                    <input
                      v-model="ankiExcludeSuspended"
                      type="checkbox"
                      class="size-3.5 accent-brand"
                      @change="previewSelectedDeck()"
                    />
                    <span>{{ t('vocabulary.ankiDetect.excludeSuspended') }}</span>
                  </label>
                </div>
              </div>

              <UiCallout v-if="ankiLowMatch !== null" variant="danger">
                {{ t('vocabulary.ankiDetect.lowMatch', { pct: ankiLowMatch }) }}
              </UiCallout>

              <div class="grid gap-3 sm:grid-cols-2">
                <label class="flex flex-col gap-1 text-xs text-ink-muted">
                  {{ t('vocabulary.imports.wordField') }}
                  <select
                    v-if="ankiFields.length"
                    v-model="ankiWordField"
                    class="nd-select !h-9 !text-sm"
                    @change="previewSelectedDeck()"
                  >
                    <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                  </select>
                  <input v-else v-model="ankiWordField" type="text" class="nd-input !h-8 !text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs text-ink-muted">
                  {{ t('vocabulary.imports.readingField') }}
                  <select v-if="ankiFields.length" v-model="ankiReadingField" class="nd-select !h-9 !text-sm">
                    <option value="">—</option>
                    <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                  </select>
                  <input v-else v-model="ankiReadingField" type="text" class="nd-input !h-8 !text-sm" />
                </label>
              </div>

              <div
                v-if="ankiDeckCardCount !== null"
                class="rounded-lg border border-line-subtle bg-surface-lift/40 px-3.5 py-2.5 text-xs text-ink-muted"
              >
                <span class="font-medium text-ink tabular-nums">{{ formatNumber(ankiDeckCardCount) }}</span>
                {{ t('vocabulary.ankiDetect.cardsFound') }}
                <span v-if="ankiSampleValues.length" class="block mt-1 text-sm text-ink truncate" lang="ja">
                  {{ ankiSampleValues.join(' · ') }}
                </span>
              </div>

              <details :open="Boolean(selectedModel)" class="rounded-lg border border-line-subtle px-3.5 py-2.5 text-xs text-ink-muted">
                <summary class="cursor-pointer font-medium hover:text-ink">
                  {{ t('vocabulary.ankiDetect.advanced') }}
                </summary>
                <div class="mt-3 grid gap-3 sm:grid-cols-2">
                  <label class="flex flex-col gap-1">
                    {{ t('vocabulary.ankiDetect.pickModel') }}
                    <select
                      v-model="selectedModel"
                      class="nd-select !h-9 !text-sm"
                      @change="loadModelFields(selectedModel)"
                    >
                      <option value="">{{ t('vocabulary.ankiDetect.anyModel') }}</option>
                      <option v-for="m in ankiModels" :key="m" :value="m">{{ m }}</option>
                    </select>
                  </label>
                  <label class="flex flex-col gap-1">
                    {{ t('vocabulary.imports.matureDays') }}
                    <input v-model.number="ankiMatureDays" type="number" min="1" max="365" class="nd-input !h-8 !text-sm" />
                  </label>
                  <label class="sm:col-span-2 flex flex-col gap-1">
                    {{ t('vocabulary.imports.decksQuery') }}
                    <input v-model="ankiCustomQuery" type="text" placeholder="deck:Mining" class="nd-input !h-8 !text-sm" />
                  </label>
                </div>
              </details>
            </template>
          </template>

          <!-- JPDB -->
          <template v-else-if="activeImport === 'jpdb'">
            <p class="text-xs text-ink-muted">{{ t('vocabulary.imports.jpdbDesc') }}</p>
            <label class="flex flex-col gap-1 text-xs text-ink-muted">
              {{ t('vocabulary.imports.jpdbApiKeyLabel') }}
              <input
                v-model="jpdbApiKey"
                type="password"
                autocomplete="off"
                :placeholder="t('vocabulary.imports.jpdbApiKeyPlaceholder')"
                class="nd-input !h-8 !text-sm"
              />
            </label>

            <div class="flex flex-col gap-1.5 text-xs text-ink-muted">
              <span>{{ t('vocabulary.imports.jpdbReviewsLabel') }}</span>
              <label
                class="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-dashed border-hairline bg-surface-lift/30 px-4 py-3 transition-colors hover:bg-lift"
              >
                <span class="flex items-center gap-2 truncate text-ink">
                  <UiBaseIcon :path="mdiCloudUploadOutline" size="18" class="text-ink-muted shrink-0" />
                  <span class="truncate">
                    {{ jpdbReviewsFile ? jpdbReviewsFile.name : t('vocabulary.imports.jpdbUploadReviews') }}
                  </span>
                </span>
                <span class="text-xs text-ink-faint shrink-0">.json</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  class="hidden"
                  :disabled="working"
                  @change="onJpdbFileChange"
                />
              </label>
            </div>
            <p class="text-xs text-ink-faint">{{ t('vocabulary.imports.keyNotStored') }}</p>
          </template>

          <!-- WANIKANI -->
          <template v-else-if="activeImport === 'wanikani'">
            <p class="text-xs text-ink-muted">{{ t('vocabulary.imports.wanikaniDesc') }}</p>
            <label class="flex flex-col gap-1 text-xs text-ink-muted">
              {{ t('vocabulary.imports.wanikaniTokenLabel') }}
              <input
                v-model="wanikaniApiKey"
                type="password"
                autocomplete="off"
                :placeholder="t('vocabulary.imports.wanikaniTokenPlaceholder')"
                class="nd-input !h-8 !text-sm"
              />
            </label>

            <div class="grid gap-3 sm:grid-cols-2">
              <label class="flex flex-col gap-1 text-xs text-ink-muted">
                {{ t('vocabulary.imports.wanikaniMinStage') }}
                <select v-model.number="wanikaniMinKnownStage" class="nd-select !h-9 !text-sm">
                  <option :value="5">{{ t('vocabulary.imports.wkStageGuru') }}</option>
                  <option :value="7">{{ t('vocabulary.imports.wkStageMaster') }}</option>
                  <option :value="8">{{ t('vocabulary.imports.wkStageEnlightened') }}</option>
                  <option :value="9">{{ t('vocabulary.imports.wkStageBurned') }}</option>
                </select>
              </label>

              <label class="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-ink">
                <input v-model="wanikaniIncludeLearning" type="checkbox" class="size-3.5 accent-brand" />
                <span>{{ t('vocabulary.imports.wanikaniIncludeLearning') }}</span>
              </label>
            </div>
            <p class="text-xs text-ink-faint">{{ t('vocabulary.imports.keyNotStored') }}</p>
          </template>

          <!-- FREQUENCY & QUICK LEVEL -->
          <template v-else-if="activeImport === 'frequency'">
            <div>
              <p class="text-sm font-medium text-ink">{{ t('vocabulary.presets.title') }}</p>
              <p class="mt-0.5 text-xs text-ink-muted">{{ t('vocabulary.presets.desc') }}</p>

              <div class="mt-3 grid gap-2 sm:grid-cols-2">
                <button
                  v-for="level in LEVELS"
                  :key="level"
                  type="button"
                  :disabled="working || loading"
                  :data-testid="`level-${level}`"
                  :aria-pressed="overview?.frequencyBootstrapRank === rankOf(level)"
                  class="flex flex-col justify-between rounded-lg border p-3.5 text-left transition-colors disabled:opacity-50 cursor-pointer"
                  :class="[
                    level === 'zero' && 'sm:col-span-2',
                    overview?.frequencyBootstrapRank === rankOf(level)
                      ? 'border-hairline bg-lift-strong'
                      : 'border-line-subtle bg-surface-lift/30 hover:bg-lift',
                  ]"
                  @click="chooseLevel(level)"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-semibold text-ink">{{ levelName(level) }}</span>
                    <AdminUiBadge v-if="rankOf(level) > 0" tone="neutral">~{{ formatNumber(rankOf(level)) }}</AdminUiBadge>
                  </div>
                  <p class="mt-1 text-xs text-ink-muted leading-relaxed">
                    {{ levelAbout(level) }}
                  </p>
                </button>
              </div>
            </div>

            <div class="border-t border-line-subtle pt-4">
              <p class="text-xs font-medium text-ink mb-2">{{ t('vocabulary.bootstrap.customRange') }}</p>
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
                <input
                  v-model.number="bootstrapSlider"
                  type="range"
                  min="0"
                  max="10000"
                  step="500"
                  class="flex-1 accent-brand"
                />
                <span class="min-w-28 text-xs font-medium text-ink tabular-nums">
                  {{
                    bootstrapSlider > 0
                      ? t('vocabulary.bootstrap.topN', { n: formatNumber(bootstrapSlider) })
                      : t('vocabulary.bootstrap.off')
                  }}
                </span>
                <button type="button" :disabled="working" class="nd-btn-accent !h-8 shrink-0" @click="applyCustomSlider()">
                  {{ t('vocabulary.bootstrap.apply') }}
                </button>
              </div>
            </div>
          </template>

          <!-- JITEN / BACKUP JSON -->
          <template v-else-if="activeImport === 'jiten'">
            <p class="text-xs text-ink-muted">{{ t('vocabulary.imports.jitenDesc') }}</p>
            <label
              class="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-hairline bg-surface-lift/30 p-8 text-center transition-colors hover:bg-lift"
            >
              <UiBaseIcon :path="mdiCloudUploadOutline" size="26" class="text-ink-muted" />
              <span class="text-sm font-medium text-ink">{{ t('vocabulary.imports.uploadJiten') }}</span>
              <span class="text-xs text-ink-faint">.json</span>
              <input type="file" accept=".json,application/json" class="hidden" :disabled="working" @change="onJitenUpload" />
            </label>
          </template>

          <!-- TEXT / ANKI .TXT / CSV -->
          <template v-else-if="activeImport === 'text'">
            <div class="flex items-start justify-between gap-3">
              <p class="text-xs text-ink-muted">{{ t('vocabulary.imports.textDesc') }}</p>
              <label class="nd-btn nd-study-btn !h-7 !px-2.5 text-xs cursor-pointer shrink-0">
                <UiBaseIcon :path="mdiCloudUploadOutline" :size="14" />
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
              rows="6"
              :placeholder="t('vocabulary.imports.textPlaceholder')"
              class="nd-input w-full font-mono text-xs leading-relaxed"
              lang="ja"
            />

            <div class="flex flex-wrap items-center gap-4">
              <div class="flex items-center gap-2 text-xs text-ink-muted">
                <span>{{ t('vocabulary.imports.importAs') }}</span>
                <fieldset class="inline-flex rounded-lg border border-hairline bg-surface-lift/40 p-0.5">
                  <button
                    v-for="st in (['known', 'ignored'] as const)"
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
                <input v-model="textImportReplace" type="checkbox" class="size-3.5 accent-brand" />
                <span>{{ t('vocabulary.imports.replacePreviousText') }}</span>
              </label>
            </div>
          </template>
        </div>
        <div v-if="activeImport === 'anki' && ankiProgress" class="mt-4 flex flex-col gap-1.5">
          <div class="flex justify-between text-xs text-ink-muted font-medium">
            <span class="capitalize">{{ ankiProgress.phase }}</span>
            <span class="tabular-nums">
              {{ formatNumber(ankiProgress.done) }} / {{ formatNumber(ankiProgress.total) }}
            </span>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-background">
            <div
              class="h-full w-full origin-left bg-brand-solid transition-transform duration-200 ease-out"
              :style="{
                transform: `scaleX(${ankiProgress.total > 0 ? ankiProgress.done / ankiProgress.total : 0.15})`,
              }"
            />
          </div>
        </div>
      </template>
      <template v-if="activeImport === 'anki' || activeImport === 'jpdb' || activeImport === 'wanikani' || activeImport === 'text'" #foot>
        <button type="button" class="nd-btn nd-study-btn" @click="activeImport = null">
          {{ t('common.cancel') }}
        </button>
        <button
          v-if="activeImport === 'anki' && ankiStatus === 'addon'"
          type="button"
          :disabled="!addonCards"
          class="nd-btn-accent"
          data-testid="vocab-addon-save"
          @click="saveAddonWords()"
        >
          {{ t('ankiAddon.vocabulary.save') }}
        </button>
        <button
          v-else-if="activeImport === 'anki'"
          type="button"
          :disabled="working || ankiStatus !== 'connected' || ankiSelectionEmpty"
          class="nd-btn-accent"
          @click="runAnkiImport()"
        >
          <UiBaseIcon :path="mdiRefresh" :size="15" :class="{ 'animate-spin': working && Boolean(ankiProgress) }" />
          {{ t('vocabulary.imports.syncAnki') }}
        </button>
        <button
          v-else-if="activeImport === 'jpdb'"
          type="button"
          :disabled="working || (!jpdbApiKey.trim() && !jpdbReviewsFile)"
          class="nd-btn-accent"
          @click="runJpdbImport()"
        >
          {{ t('vocabulary.imports.importJpdbButton') }}
        </button>
        <button
          v-else-if="activeImport === 'wanikani'"
          type="button"
          :disabled="working || !wanikaniApiKey.trim()"
          class="nd-btn-accent"
          @click="runWaniKaniImport()"
        >
          {{ t('vocabulary.imports.importWaniKaniButton') }}
        </button>
        <button
          v-else-if="activeImport === 'text'"
          type="button"
          :disabled="working || !textImportContent.trim()"
          class="nd-btn-accent"
          @click="runTextImport()"
        >
          {{ t('vocabulary.imports.importTextButton') }}
        </button>
      </template>
    </StudyWindow>

    <!-- ============================================================ -->
    <!-- MODAL: + ADD WORDS (Quick lookup + Import shortcuts)         -->
    <!-- ============================================================ -->
    <StudyWindow size="list" :open="showAddModal" :title="t('vocabulary.addModal.title')" @close="showAddModal = false">
      <p class="mb-4 text-sm text-ink-muted">{{ t('vocabulary.addModal.subtitle') }}</p>
      <StudySegments v-model="addModalTab" :options="addWays" :label="t('vocabulary.addModal.title')" class="mb-4 w-fit max-sm:w-full" test-id="vocabulary-add" />
      <div>
        <template v-if="addModalTab === 'lookup'">
          <form class="flex gap-2" @submit.prevent="runWordSearch()">
            <input
              v-model="wordSearchQuery"
              type="search"
              data-autofocus
              :placeholder="t('vocabulary.wordSearch.placeholder')"
              class="nd-input flex-1"
            />
            <button type="submit" :disabled="wordSearching" class="nd-btn-accent shrink-0">
              <UiBaseIcon :path="mdiMagnify" size="16" />
              {{ t('vocabulary.wordSearch.button') }}
            </button>
          </form>

          <div
            v-if="wordSearchResults.length > 0"
            class="mt-3 max-h-72 overflow-y-auto rounded-lg border border-line-subtle bg-surface-lift/40 divide-y divide-line-subtle text-xs"
          >
            <div
              v-for="w in wordSearchResults"
              :key="w.wordId"
              class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
            >
              <div class="min-w-0 flex-1">
                <span class="font-medium text-sm text-ink" lang="ja">{{ w.headword }}</span>
                <span v-if="w.reading && w.reading !== w.headword" class="ms-1.5 text-ink-muted" lang="ja">
                  {{ w.reading }}
                </span>
                <p v-if="w.gloss" class="text-xs text-ink-muted truncate mt-0.5">{{ w.gloss }}</p>
              </div>
              <!-- The same menu as in the list of words: it says where they study it, if they do. -->
              <div class="shrink-0" data-testid="word-search-state">
                <StudyWordState :word="withState(w)" where="vocabulary-search" />
              </div>
            </div>
          </div>
          <p v-else-if="wordSearchAttempted && !wordSearching" class="mt-3 text-xs text-ink-muted">
            {{ t('vocabulary.wordSearch.noResults') }}
          </p>
        </template>

        <div v-else class="grid gap-2.5 sm:grid-cols-2">
          <button
            v-for="tile in importTiles"
            :key="tile.key"
            type="button"
            class="group flex items-start gap-3 rounded-xl border border-line-subtle bg-surface-lift/40 p-3.5 text-left transition-colors hover:border-hairline hover:bg-lift cursor-pointer"
            @click="chooseSource(tile.key)"
          >
            <div class="flex size-9 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
              <UiBaseIcon :path="tile.icon" size="18" />
            </div>
            <div class="min-w-0">
              <p class="text-sm font-semibold text-ink group-hover:text-brand transition-colors">{{ tile.title }}</p>
              <p class="mt-0.5 text-xs text-ink-muted line-clamp-2">{{ tile.desc }}</p>
            </div>
          </button>
        </div>
      </div>
    </StudyWindow>

    <!-- ============================================================ -->
    <!-- MODAL: EXPORT VOCABULARY                                     -->
    <!-- ============================================================ -->
    <StudyWindow size="list" :open="showExportModal" :title="t('vocabulary.exportModal.title')" @close="showExportModal = false">
      <p class="mb-3 text-sm text-ink-muted">{{ t('vocabulary.export.filterDesc') }}</p>
      <StudySegments v-model="exportState" :options="exportLists" :label="t('vocabulary.export.filterLabel')" class="mb-5" />
      <div v-for="file in exportFiles" :key="file.type" class="export-file">
        <div class="min-w-0">
          <p class="source-name">{{ file.name }}</p>
          <p class="source-about">{{ file.about }}</p>
        </div>
        <button type="button" class="nd-btn nd-study-btn shrink-0" @click="downloadExport(file.type)">
          <UiBaseIcon :path="mdiDownloadOutline" size="15" />
          {{ file.action }}
        </button>
      </div>
    </StudyWindow>

    <!-- ============================================================ -->
    <!-- MODAL: WORD SET WORDS INSPECTOR                              -->
    <!-- ============================================================ -->
    <StudyWindow size="wide" :open="!!inspectedSet" :title="inspectedSet?.name ?? ''" @close="closeWordSetModal()">
      <template v-if="inspectedSet">
        <p v-if="inspectedSet.description" class="mb-4 text-sm text-ink-muted">{{ inspectedSet.description }}</p>
        <div class="set-top">
          <input
            v-model="inspectedQuery"
            type="search"
            :aria-label="t('vocabulary.wordsTable.searchPlaceholder')"
            :placeholder="t('vocabulary.wordsTable.searchPlaceholder')"
            class="nd-input !h-9 min-w-0 flex-1 !text-sm"
          />
          <StudySegments small :model-value="inspectedSet.subscriptionState ?? 'off'" :options="subscriptions" :label="t('vocabulary.wordSets.colStatus')" :disabled="working" @update:model-value="setInspected" />
        </div>

        <div>
          <table class="nd-study-table set-table">
            <thead>
              <tr>
                <th>{{ t('vocabulary.wordsTable.colWord') }}</th>
                <th>{{ t('vocabulary.wordsTable.colMeaning') }}</th>
                <th>{{ t('vocabulary.wordsTable.colState') }}</th>
              </tr>
            </thead>

            <tbody v-if="inspectingLoading && inspectedWords.length === 0" role="status">
              <tr v-for="n in 8" :key="n">
                <td><span class="nd-study-bone w-20" /></td>
                <td><span class="nd-study-bone w-40" /></td>
                <td><span class="nd-study-bone w-24" /></td>
              </tr>
            </tbody>

            <tbody v-else-if="inspectedWords.length === 0">
              <tr>
                <td colspan="3">
                  <AdminUiEmpty
                    :icon="mdiBookOpenPageVariantOutline"
                    :text="t('vocabulary.wordsTable.emptySearch')"
                  />
                </td>
              </tr>
            </tbody>

            <tbody v-else class="transition-opacity duration-150" :class="{ 'opacity-55': inspectingLoading }">
              <tr v-for="w in inspectedWords" :key="w.wordId">
                <td>
                  <div class="word-name">
                    <NuxtLink :to="localePath({ path: '/search', query: { q: w.headword } })" lang="ja">{{ w.headword }}</NuxtLink>
                    <small v-if="w.reading && w.reading !== w.headword" lang="ja">{{ w.reading }}</small>
                  </div>
                </td>
                <td>
                  <span class="line-clamp-2">{{ w.gloss || '—' }}</span>
                </td>
                <!-- As in the list of words: how it stands, where it is studied, and its menu. -->
                <td data-testid="word-set-state">
                  <StudyWordState :word="withState(w)" where="word-set-inspector" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <template v-if="inspectedTotal > WORD_SET_PAGE_SIZE" #foot>
        <StudyCardsFoot
          class="set-foot"
          :range="rangeOf(inspectedPage, WORD_SET_PAGE_SIZE, inspectedWords.length, inspectedTotal)"
          :page="inspectedPage"
          :pages="Math.ceil(inspectedTotal / WORD_SET_PAGE_SIZE)"
          @go="goToWordSetPage"
        />
      </template>
    </StudyWindow>

    <!-- ============================================================ -->
    <!-- MODAL: NEEDS REVIEW (Unmatched & Ambiguous Resolver)         -->
    <!-- ============================================================ -->
    <StudyWindow :open="showReviewQueue && totalUnmatched > 0" :title="`${t('vocabulary.review.title')} · ${formatNumber(totalUnmatched)}`" @close="showReviewQueue = false">
      <p class="mb-2 text-sm text-ink-muted">{{ t('vocabulary.review.desc') }}</p>
      <div class="divide-y divide-line-subtle">
        <div v-for="item in unmatched.slice(0, 100)" :key="item.id" class="py-3.5">
          <div class="flex flex-wrap items-start justify-between gap-3 text-sm">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-medium text-ink" lang="ja">{{ item.raw }}</span>
                <AdminUiBadge tone="neutral">
                  {{ t(`vocabulary.review.reasons.${item.reason}`, item.reason) }}
                </AdminUiBadge>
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
                  class="inline-flex items-center gap-1.5 rounded-lg border border-line-subtle bg-surface-lift/50 px-2.5 py-1 text-xs hover:border-hairline hover:bg-lift transition-colors cursor-pointer"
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
              class="nd-btn nd-study-btn !h-7 !px-2.5 text-xs shrink-0"
              @click="saveAlias(item.raw, null)"
            >
              {{ t('vocabulary.review.notAWord') }}
            </button>
          </div>
        </div>
      </div>
      <template v-if="hasDismissableNonWords" #foot>
        <button type="button" :disabled="working" class="nd-btn nd-study-btn" @click="handleDismissNonWords()">{{ t('vocabulary.review.dismissNonWords') }}</button>
      </template>
    </StudyWindow>

    <!-- ============================================================ -->
    <!-- MODAL: CONFIRMATION (Clear source / Reset all)               -->
    <!-- ============================================================ -->
    <CommonConfirmModal
      :visible="Boolean(pendingConfirm)"
      :title="pendingConfirm?.title ?? ''"
      :description="pendingConfirm?.description ?? ''"
      :confirm-label="pendingConfirm?.confirmLabel"
      z-index-class="z-70"
      @confirm="executePendingConfirm()"
      @cancel="pendingConfirm = null"
    />
  </div>
</template>

<style scoped>
.vocabulary-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.vocabulary-head h1 {
  min-width: 0;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.4;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.vocabulary-tabs {
  margin-bottom: 20px;
}

.vocabulary-tabs small {
  margin-inline-start: 6px;
  font-size: 13px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.vocabulary-hint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  padding: 14px 14px 14px 20px;
}

.vocabulary-review {
  color: var(--study-learn);
}

.vocabulary-groups {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 2px;
  margin-bottom: 12px;
}

/* Its corners cut what it holds, and its last line stays in sight with the page. */
.vocabulary-list {
  overflow: clip;
}

.vocabulary-picked {
  position: sticky;
  z-index: 3;
  top: 0;
  display: flex;
  min-height: 52px;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 20px;
  border-bottom: 1px solid var(--line);
  background: var(--study-panel);
  font-size: 14px;
}

.vocabulary-picked > :first-child {
  margin-inline-end: auto;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.vocabulary-picked .nd-btn {
  height: 32px;
  border-radius: 8px;
  font-size: 13px;
}

.vocabulary-picked__clear {
  padding: 4px 6px;
  font-size: 13px;
  color: var(--ink-muted);
}

.vocabulary-picked__clear:hover {
  color: var(--ink);
}

.word-table {
  table-layout: fixed;
}

.word-table th:first-child {
  width: 48px;
}

.word-table th:nth-child(2) {
  width: 25%;
}

.word-table th:last-child {
  width: 45%;
}

.word-table tr > :is(th, td):first-child {
  padding: 0;
}

.word-name {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 4px 10px;
  white-space: nowrap;
}

.word-name a {
  min-width: 0;
  overflow: hidden;
  font-size: 18px;
  font-weight: 600;
  text-overflow: ellipsis;
}

.word-name a:hover {
  text-decoration: underline;
  text-decoration-color: var(--line-hover);
  text-underline-offset: 4px;
}

.word-name small {
  min-width: 0;
  overflow: hidden;
  flex: 0 1000 auto;
  font-size: 13px;
  text-overflow: ellipsis;
  color: var(--ink-faint);
}

.source-table td {
  height: 60px;
}

.source-name {
  font-size: 15px;
  font-weight: 600;
  text-align: start;
  color: var(--ink);
}

.source-about {
  font-size: 13px;
  line-height: 1.45;
  color: var(--ink-muted);
}

.source-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-muted);
}

.source-status::before {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--ink-faint);
  content: '';
}

.source-status.is-on {
  color: var(--ink);
}

.source-status.is-on::before {
  background: var(--study-mature);
}

.source-count-label {
  display: none;
}

.export-file {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-block: 14px;
  border-top: 1px solid var(--study-line);
}

.set-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}

.set-table {
  table-layout: fixed;
}

.set-table tr > :is(th, td):first-child {
  padding-inline-start: 0;
}

.set-table th:last-child {
  width: 46%;
}

.set-foot.set-foot {
  position: static;
  min-height: 0;
  flex: 1;
  padding: 0;
  border: 0;
  background: none;
}

@container (max-width: 48rem) {
  .source-table,
  .source-table tbody {
    display: block;
  }

  .source-table thead {
    display: none;
  }

  .source-count-label {
    display: inline;
  }

  .source-table tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px;
    align-items: center;
    padding: 14px 16px;
  }

  .source-table tr + tr {
    border-top: 1px solid var(--study-line);
  }

  .source-table tr > td {
    height: auto;
    min-width: 0;
    padding: 0;
    border: 0;
    overflow-wrap: anywhere;
  }

  .source-table td:first-child,
  .source-table td:nth-child(4) {
    grid-column: 1 / -1;
    text-align: start;
  }

  .source-table td:nth-child(4) > div {
    max-width: 100%;
    flex-wrap: wrap;
  }

  /* What it has in one line, and what can be done at its end. */
  .is-sources tr {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 14px;
  }

  .is-sources td:first-child {
    flex-basis: 100%;
  }

  .is-sources td:nth-child(4) {
    margin-inline-start: auto;
  }

  .word-table,
  .word-table :is(thead, tbody) {
    display: block;
  }

  .word-table tr {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) minmax(0, 42%);
    align-items: center;
    gap: 2px 0;
  }

  .word-table tbody tr {
    padding: 11px 16px 12px 0;
    border-top: 1px solid var(--study-line);
  }

  .word-table tr > :is(th, td) {
    display: flex;
    width: auto;
    height: auto;
    min-width: 0;
    align-items: center;
    padding: 0;
    border: 0;
  }

  .word-table th {
    min-height: 43px;
  }

  .word-table th:nth-child(n + 3) {
    display: none;
  }

  .word-table td > * {
    min-width: 0;
  }

  .word-table td:first-child {
    height: 100%;
    grid-area: 1 / 1 / 3 / 2;
  }

  .word-table td:nth-child(3) {
    grid-area: 2 / 2;
    color: var(--ink-muted);
  }

  .word-table td:nth-child(4) {
    grid-area: 1 / 3 / 3 / 4;
    padding-inline-start: 12px;
  }

  .word-table td[colspan] {
    grid-area: 1 / 1 / 2 / -1;
    justify-content: center;
  }

  .word-name {
    flex-wrap: wrap;
  }

  .word-name a {
    font-size: 19px;
    font-weight: 500;
  }
}

@media (max-width: 640px) {
  .vocabulary-head {
    margin-bottom: 0;
  }

  /* Only their icons, beside the name of the page. */
  .vocabulary-head :is(.nd-btn, .nd-btn-accent):has(.vocabulary-head__text) {
    width: 42px;
    height: 42px;
    padding: 0;
    border-radius: 12px;
  }

  .vocabulary-head__text {
    display: none;
  }

  .vocabulary-hint {
    align-items: stretch;
    flex-direction: column;
    padding: 16px;
  }

  .vocabulary-hint .nd-btn {
    height: auto;
    min-height: 40px;
    flex: 1;
    white-space: normal;
  }

  .vocabulary-picked {
    padding-inline: 16px;
  }

  /* The way out goes beside how many there are, and what can be done under both. */
  .vocabulary-picked::after {
    flex-basis: 100%;
    content: '';
  }

  .vocabulary-picked__clear,
  .vocabulary-picked::after {
    order: 1;
  }

  .vocabulary-picked .nd-btn {
    order: 2;
  }

  .export-lists :deep(.study-line__row) {
    flex-wrap: wrap;
  }

  .export-lists :deep(:is(.study-line__name, .segments)) {
    flex-basis: 100%;
  }

  .export-lists :deep(.segments label) {
    padding-inline: 4px;
  }

  .set-table :deep(.word-place) {
    display: none;
  }

  .set-top > .nd-input {
    flex-basis: 100%;
  }

  .set-top > :last-child {
    width: 100%;
  }

  .set-table,
  .set-table tbody {
    display: block;
  }

  .set-table thead {
    display: none;
  }

  .set-table tbody tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto);
    align-items: center;
    gap: 2px 12px;
    padding-block: 11px;
    border-top: 1px solid var(--study-line);
  }

  .set-table tbody tr > td {
    height: auto;
    min-width: 0;
    padding: 0;
    border: 0;
  }

  .set-table td:nth-child(2) {
    grid-row: 2;
    grid-column: 1 / -1;
    color: var(--ink-muted);
  }
}
</style>
