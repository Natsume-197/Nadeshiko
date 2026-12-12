<script setup lang="ts">
import {
  mdiClose,
  mdiCogOutline,
  mdiHistory,
  mdiChevronLeft,
  mdiChevronRight,
  mdiCheck,
  mdiEye,
  mdiEyeOffOutline,
  mdiMagnify,
  mdiOpenInNew,
  mdiPause,
  mdiPlay,
  mdiRefresh,
  mdiSync,
  mdiUndoVariant,
} from '@mdi/js';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { requestRescueQuota, type RescueQuota } from '~/utils/cardRescueQuota';
import type { ReviewInfo } from '~/utils/cardHealth';
import CardHealthSetup from '~/components/user/CardHealthSetup.vue';
import CardHealthChecks from '~/components/user/CardHealthChecks.vue';
import { readLeechIndex, saveLeechIndex, scanLeeches, type LeechIndex, type HealthSession, type QueueScan } from '~/utils/liveLeeches';
import { readLastLapses, readLeechMetadata, type LeechMetadata } from '~/utils/leechMetadata';
import { useVocabulary } from '~/composables/useVocabulary';
import { ankiStore, getSentenceMappedFields, type AnkiNoteSnapshot } from '~/stores/anki';
import { usePlayerStore } from '~/stores/player';
import type { SearchResult } from '~/types/search';
import { isMobileBrowser } from '~/utils/ankiAddress';
import { handleApiError } from '~/utils/apiError';
import {
  deleteLeechUndo,
  listLeechUndos,
  saveLeechUndo,
  type LeechUndoRecord,
} from '~/utils/leechUndoStore';


interface LeechClipItem {
  result: SearchResult;
  watchedMatch: boolean;
  matchTier: 'i1' | 'fallback';
}

interface LeechWordItem {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
  rank: number | null;
  jlpt: string | null;
  state: string;
  lapses: number;
  isLeech: boolean;
  cardCount: number;
  suspendedCount: number;
  ankiNoteId: number | null;
  clips: LeechClipItem[];
  busy?: boolean;
  dictionaryId?: number;
  lookedUp?: boolean;
  fetched?: boolean;
}

interface LeechRescueResponse {
  total: number;
  hasAnkiSource: boolean;
  busy: boolean;
  items: LeechWordItem[];
}

const PAGE_SIZE = 20;
const AUTOPLAY_STORAGE_KEY = 'nd:leech-rescue-autoplay';

const { t, locale } = useI18n();
const localePath = useLocalePath();
const { formatNumber } = useFormat();
const { mediaName } = useMediaName();
const { shouldBlur } = useContentRating();
const anki = ankiStore();
const playerStore = usePlayerStore();
const { overview: vocabOverview, loadOverview, markWord } = useVocabulary();

const allCardsCount = inject('cardHealthCount', ref<number | null>(null));
const healthSession = inject('cardHealthSession', shallowRef<HealthSession | null>(null));
const changedNote = shallowRef<AnkiNoteSnapshot | null>(null);
const queueScan = shallowRef<QueueScan | null>(null);
const live = ref(false);
const lastChecked = ref(0);
const loading = ref(true);
const loadError = ref(false);
const loadingMore = ref(false);
const DEFAULT_LAPSES = 4;
const minimumLapses = ref(DEFAULT_LAPSES);

const total = ref(0);
const hasAnkiSource = ref(false);
const items = ref<LeechWordItem[]>([]);
/** Server offset of the next page: rows fetched minus rows the reader removed (ignored) from the result set. */
const nextOffset = ref(0);

/** Position in the frozen list of word IDs for the current drawer session. */
const currentIndex = ref(0);
const clipIndexByWord = ref<Record<number, number>>({});
const loadingMoreClipsFor = ref(new Set<number>());
const revealedSegments = ref<Set<string>>(new Set());

// AnkiConnect live note inspection & update state
const isMobile = ref(false);
const ankiConnected = ref(false);
const checkingAnki = ref(false);
const scanProgress = ref('');
const initializing = ref(true);
const auditProgress = ref<string | null>(null);
const connecting = computed(() => initializing.value || checkingAnki.value);
const syncing = computed(() => connecting.value || auditProgress.value !== null);
const awaitingSource = computed(() => !live.value && !items.value.length && (loading.value || connecting.value));
const syncLabel = computed(() => {
  const batch = queueScan.value;
  if (batch?.shared != null && allCardsCount.value != null) {
    return formatNumber(batch.direct + Math.min(batch.shared, batch.completed)) + ' / ' + formatNumber(allCardsCount.value);
  }
  return auditProgress.value || scanProgress.value;
});
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
let fallbackPending = false;
const pendingReads = new Set<AbortController>();

// A stalled local bridge or API must never leave the page waiting indefinitely.
async function readWithTimeout<T>(read: (signal: AbortSignal) => Promise<T>, ms = 8000): Promise<T> {
  const controller = new AbortController();
  pendingReads.add(controller);
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Leech read cancelled')), { once: true });
    });
    return await Promise.race([read(controller.signal), aborted]);
  } finally {
    clearTimeout(timer);
    pendingReads.delete(controller);
  }
}
const resolvedNoteIdByWord = ref<Record<number, number | null>>({});
const noteSnapshotByNoteId = shallowRef<Record<number, AnkiNoteSnapshot | null>>({});
const loadingNoteForWord = ref<number | null>(null);

const selectedFieldKeys = ref<string[]>([]);
const removeLeechTag = ref(true);
const unsuspendCards = ref(true);
const updatingAnki = ref(false);
const revertingNoteId = ref<number | null>(null);
const markingWordId = ref<number | null>(null);

const undoByWordId = ref<Record<number, LeechUndoRecord>>({});
const undoByNoteId = ref<Record<number, LeechUndoRecord>>({});

const autoplay = ref(true);


const historyRecords = computed(() => Object.values(undoByNoteId.value).sort((a,b) => b.updatedAt - a.updatedAt));
const drawerOpen = ref(false);
type RescueTab = 'leeches' | 'risk' | 'rescued' | 'cards' | 'issues' | 'settings';
const rescueTab = ref<RescueTab>('cards');
const visibleWordIds = shallowRef<number[]>([]);
const recentOrder = ref(false);
const visibleHistoryIds = shallowRef<number[]>([]);
let inFlightNotes: Record<number, AnkiNoteSnapshot> | null = null;
function visibleNotes() {
  const ids = [selectedItem.value, ...pageItems.value].flatMap(item => item?.ankiNoteId ? [item.ankiNoteId] : []);
  return [...ids, ...visibleHistoryIds.value];
}
function publishVisibleNotes() {
  if (!inFlightNotes) return;
  const additions: Record<number, AnkiNoteSnapshot> = {};
  for (const id of visibleNotes()) {
    const snap = inFlightNotes[id];
    if (snap && snap !== noteSnapshotByNoteId.value[id]) additions[id] = snap;
  }
  if (Object.keys(additions).length) {
    noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, ...additions };
  }
}
function visiblePage(ids: number[], recent: boolean, historyIds: number[]) {
  visibleHistoryIds.value = historyIds;
  visibleWordIds.value = ids;
  recentOrder.value = recent;
  publishVisibleNotes();
}
const session = ref<number[]>([]);
const latestUndo = ref<LeechUndoRecord | null>(null);
const metadata = shallowRef<Record<number, LeechMetadata>>({});
const metadataLoading = ref(false);
const editor = ref<HTMLElement | null>(null);
const locked = computed(() => updatingAnki.value || revertingNoteId.value !== null || markingWordId.value !== null);
const sessionItems = computed(() => {
  return session.value.flatMap(id => byWordId.value.get(id) ?? []);
});
const selectedItem = computed(() => drawerOpen.value ? sessionItems.value[currentIndex.value] ?? null : null);
const isFeedEnd = computed(() => drawerOpen.value && !selectedItem.value);

function detailsFor(item: LeechWordItem) {
  const id = item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId];
  return id ? metadata.value[id] : undefined;
}

function undoFor(item: LeechWordItem) {
  const id = item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId];
  return id ? undoByNoteId.value[id] : undoByWordId.value[item.wordId];
}

const noteIds = computed(() => live.value ? [] : [...new Set(items.value.map(item => item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId])
  .filter((id): id is number => !!id))]);
watch([noteIds, ankiConnected], async ([ids, connected], _, onCleanup) => {
  if (live.value) { metadataLoading.value = false; return; }
  let stale = false;
  onCleanup(() => { stale = true; });
  metadataLoading.value = false;
  if (!connected) {
    metadata.value = {};
    return;
  }
  const missing = ids.filter(id => !metadata.value[id]);
  if (!missing.length) return;
  metadataLoading.value = true;
  try {
    for (let i = 0; i < missing.length; i += PAGE_SIZE) {
      const data = await readLeechMetadata(missing.slice(i, i + PAGE_SIZE), (action, params, options) =>
        anki.executeAction(action, params, options));
      if (stale) return;
      metadata.value = { ...metadata.value, ...data };
    }
  } catch {
    // Local review history is optional, including on older AnkiConnect versions.
  } finally {
    if (!stale) metadataLoading.value = false;
  }
});

// A note is in exactly one queue. History survives removal of the Anki tag.
const queues = computed(() => {
  const leeches: LeechWordItem[] = [];
  const risk: LeechWordItem[] = [];
  for (const item of items.value) {
    if (undoFor(item)) continue;
    if (item.isLeech) leeches.push(item);
    else if (item.lapses >= minimumLapses.value) risk.push(item);
  }
  return { leeches, risk };
});
const showCards = computed(() => rescueTab.value === 'cards' || rescueTab.value === 'issues' || rescueTab.value === 'settings');
const queue = computed(() => rescueTab.value === 'leeches' || rescueTab.value === 'risk' ? queues.value[rescueTab.value] : []);
const suspendedCount = computed(() => queue.value.filter(item => item.suspendedCount > 0).length);
const issueCount = ref<number | null>(null);
const rescueTabs = computed(() => [
  { id: 'cards', label: t('cardHealth.all'), count: allCardsCount.value },
  { id: 'leeches', label: t('vocabulary.wordsTable.leeches'), count: queues.value.leeches.length },
  { id: 'risk', label: t('mining.leeches.frequentLapses'), count: queues.value.risk.length },
  { id: 'issues', label: t('cardHealth.otherIssues'), count: issueCount.value },
  { id: 'rescued', label: t('mining.leeches.rescued'), count: historyRecords.value.length },
] as const);
const partialCount = computed(() => live.value ? !lastChecked.value : nextOffset.value < total.value);
const reviews = computed(() => {
  const records: ReviewInfo[] = [];
  for (const status of ['leeches', 'risk'] as const) {
    for (const item of queues.value[status]) {
      const details = detailsFor(item);
      records.push({
        id: item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId] ?? -item.wordId,
        status, wordId: item.wordId, word: item.headword,
        // Dictionary lookups resolve independently. Only the visible row or
        // an active search needs to track a change to these fields.
        get reading() { return item.reading; },
        get gloss() { return item.gloss; },
        lapses: item.lapses, decks: details?.decks, lastLapse: details?.lastLapse,
      });
    }
  }
  for (const record of historyRecords.value) {
    const details = metadata.value[record.noteId];
    records.push({
      id: record.noteId, status: 'rescued', word: record.headword, updatedAt: record.updatedAt,
      lapses: details?.lapses, lastLapse: details?.lastLapse, decks: details?.decks,
    });
  }
  return records;
});
function undoReview(id: number) {
  const record = undoByNoteId.value[id];
  if (record) void revertAnkiUpdate(record);
}

function examplePath(item: LeechWordItem) {
  return localePath(`/search/${encodeURIComponent(item.headword)}`);
}

// Prioritize the drawer, then the visible page. Keep search traffic bounded.
let workers = 0;
let pending: LeechWordItem[] = [];
const byWordId = computed(() => new Map(items.value.map(item => [item.wordId, item])));
const pageItems = computed(() => visibleWordIds.value.flatMap(id => byWordId.value.get(id) ?? []));

// Review logs can dwarf the notes. Read them for the visible rows, or for
// the full queue only when the user needs a global last-lapse ordering.
const dated = new Map<number, number | null>();
const historyTargets = computed(() => {
  if (!live.value || !ankiConnected.value) return [];
  if (rescueTab.value === 'rescued') return visibleHistoryIds.value;
  if (rescueTab.value === 'settings' || (issueCount.value === 0 && rescueTab.value === 'issues')) return [];
  const targets = recentOrder.value && !showCards.value && !checkingAnki.value ? queue.value : pageItems.value;
  return targets.flatMap(item => item.ankiNoteId && item.lapses > 0 ? [item.ankiNoteId] : []).concat(visibleHistoryIds.value);
});
// Start reading visible dates as soon as the card IDs arrive. The first and
// final publications of the same scan must not cancel or repeat that read.
const historyKey = computed(() => historyTargets.value.filter(id => noteSnapshotByNoteId.value[id]?.cards.length).join(','));
const historyGeneration = ref(0);
watch([historyKey, historyGeneration], async (_, __, cleanup) => {
  const ids = historyTargets.value.filter(id => !dated.has(id) && noteSnapshotByNoteId.value[id]?.cards.length);
  if (!ids.length) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const updates: Record<number, LeechMetadata> = {};
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    const cards = (id: number) => noteSnapshotByNoteId.value[id]?.cards ?? [];
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const dates = await readLastLapses(batch.flatMap(cards), (action, params, options) =>
      anki.executeAction(action, params, { ...options, signal }));
    if (controller.signal.aborted) return;
    if (signal.aborted || !dates) break;
    for (const id of batch) {
      const details = metadata.value[id];
      if (!details) continue;
      const latest = Math.max(0, ...cards(id).map(card => dates[card] ?? 0));
      updates[id] = { ...details, lastLapse: latest || null };
    }
  }
  for (const [id, details] of Object.entries(updates)) dated.set(Number(id), details.lastLapse);
  if (healthSession.value && !checkingAnki.value) healthSession.value.dates = dated;
  metadata.value = { ...metadata.value, ...updates };
});
// Cached headwords are enough to query Nadeshiko even when Anki is closed.
watch([pageItems, selectedItem, live, showCards], () => {
  if (!live.value) return;
  pending = [...new Set([...(selectedItem.value ? [selectedItem.value] : []), ...(showCards.value ? [] : pageItems.value)])]
    .filter(item => !item.lookedUp);
  while (pending.length && workers < 2) void fillPage();
});

async function fillPage() {
  workers++;
  try {
    while (pending.length && !disposed) {
      const item = pending.shift()!;
      item.lookedUp = true;
      await resolveDictionary(item);
    }
  } finally {
    workers--;
  }
}

async function resolveDictionary(item: LeechWordItem) {
  try {
    const result = await readWithTimeout(signal => $fetch<{ words: Array<{
      wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; state: string;
    }> }>(`/v1/user/vocabulary/search?q=${encodeURIComponent(item.headword)}`, { signal, retry: 0 }));
    const exact = result.words.filter(word => word.headword === item.headword && (!item.reading || word.reading === item.reading));
    if (exact.length !== 1) return;
    const word = exact[0]!;
    item.dictionaryId = word.wordId;
    item.reading ||= word.reading;
    item.gloss = word.gloss;
    item.rank = word.rank;
    item.state = word.state;
    if (word.state === 'ignored' && item.ankiNoteId && !drawerOpen.value) {
      hiddenNotes.add(item.ankiNoteId);
      items.value = items.value.filter(row => row !== item);
      total.value = nextOffset.value = items.value.length;
    }
  } catch {
    // Dictionary enrichment is optional for editing an Anki note.
  }
}

function lapseDate(timestamp?: number | null) {
  if (!timestamp) return '—';
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const delta = (day(new Date(timestamp)) - day(new Date())) / 86400000;
  return new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto' }).format(delta, 'day');
}

function openEditor(wordId: number, sequence: number[]) {
  const index = sequence.indexOf(wordId);
  if (index < 0) return;
  session.value = sequence;
  currentIndex.value = -1;
  drawerOpen.value = true;
  goTo(index);
}

function closeEditor() {
  if (locked.value) return;
  drawerOpen.value = false;
  latestUndo.value = null;
  stopPreview();
}

watch(selectedItem, () => {
  if (editor.value) editor.value.scrollTop = 0;
});

const selectedClipIndex = computed(() => {
  const item = selectedItem.value;
  if (!item || item.clips.length === 0) return 0;
  const idx = clipIndexByWord.value[item.wordId] ?? 0;
  return Math.max(0, Math.min(idx, item.clips.length - 1));
});

const selectedClip = computed<LeechClipItem | null>(() => {
  const item = selectedItem.value;
  if (!item || item.clips.length === 0) return null;
  return item.clips[selectedClipIndex.value] ?? item.clips[0] ?? null;
});

const clipIsBlurred = computed(() => {
  const clip = selectedClip.value;
  if (!clip) return false;
  const rating = clip.result.segment.contentRating;
  return Boolean(rating) && shouldBlur(rating) && !revealedSegments.value.has(clip.result.segment.publicId);
});

const clipTranslation = computed(() => {
  const seg = selectedClip.value?.result.segment;
  if (!seg) return null;
  if (locale.value.startsWith('es') && seg.textEs?.content) return seg.textEs.content;
  return seg.textEn?.content ?? null;
});

const sentenceMappedFields = computed(() => getSentenceMappedFields(anki.activeProfile));

const activeNoteId = computed<number | null>(() => {
  const item = selectedItem.value;
  if (!item) return null;
  if (item.wordId in resolvedNoteIdByWord.value) {
    return resolvedNoteIdByWord.value[item.wordId] ?? null;
  }
  return item.ankiNoteId ?? null;
});

const activeSnapshot = computed<AnkiNoteSnapshot | null>(() => {
  const nid = activeNoteId.value;
  if (!nid) return null;
  return noteSnapshotByNoteId.value[nid] ?? null;
});

const compatibleMappedFields = computed(() => {
  const snap = activeSnapshot.value;
  if (!snap) return sentenceMappedFields.value;
  return sentenceMappedFields.value.filter((f) => f.key in snap.fields);
});

type PreviewKind = 'image' | 'audio' | 'sentence' | 'translation' | 'info';

/** Which part of the card a mapped field fills, read from its template placeholders. */
function fieldKinds(template: string): PreviewKind[] {
  const kinds: PreviewKind[] = [];
  if (template.includes('{image}')) kinds.push('image');
  if (template.includes('{sentence-audio}')) kinds.push('audio');
  if (/\{(?:sentence-jp|content_jp_highlight|sentence-furigana)\}/.test(template)) kinds.push('sentence');
  if (/\{(?:sentence-en|sentence-es)\}/.test(template)) kinds.push('translation');
  if (template.includes('{sentence-info}')) kinds.push('info');
  return kinds;
}

function firstImageFilename(raw: string | undefined): string | null {
  const match = /<img\b[^>]*\bsrc=["']?([^"'>\s]+)/i.exec(raw ?? '');
  return match?.[1] ? match[1].replace(/&amp;/g, '&') : null;
}

function firstSoundFilename(raw: string | undefined): string | null {
  const match = /\[sound:([^\]]+)\]/i.exec(raw ?? '');
  return match?.[1] ?? null;
}

interface CardSide {
  imageFile: string | null;
  audioFile: string | null;
  sentence: string | null;
  translation: string | null;
}

/** The reader's card as it is in Anki today, reduced to the parts this page can replace. */
const oldCard = computed<CardSide | null>(() => {
  const snap = activeSnapshot.value;
  if (!snap) return null;
  const side: CardSide = { imageFile: null, audioFile: null, sentence: null, translation: null };
  for (const field of compatibleMappedFields.value) {
    const raw = snap.fields[field.key];
    for (const kind of fieldKinds(field.value)) {
      if (kind === 'image') side.imageFile ??= firstImageFilename(raw);
      if (kind === 'audio') side.audioFile ??= firstSoundFilename(raw);
      if (kind === 'sentence') side.sentence ??= summarizeAnkiField(raw).text || null;
      if (kind === 'translation') side.translation ??= summarizeAnkiField(raw).text || null;
    }
  }
  // Notes often keep the picture or sentence audio in a field the profile does not map (e.g. "Picture"),
  // so fall back to the first image and sound found anywhere on the note.
  for (const raw of Object.values(snap.fields)) {
    side.imageFile ??= firstImageFilename(raw);
    side.audioFile ??= firstSoundFilename(raw);
  }
  return side;
});

/** For each card part, whether the update will overwrite it (some selected field fills that part). */
const replacedKinds = computed<Set<PreviewKind>>(() => {
  const out = new Set<PreviewKind>();
  for (const field of compatibleMappedFields.value) {
    if (!selectedFieldKeys.value.includes(field.key)) continue;
    for (const kind of fieldKinds(field.value)) out.add(kind);
  }
  return out;
});

/** Data URLs for media read from the reader's Anki folder, keyed by filename. `null` means Anki had no such file. */
const ankiMedia = ref<Record<string, string | null>>({});
const playingOldAudio = ref(false);
let oldAudioEl: HTMLAudioElement | null = null;

async function loadAnkiMedia(filename: string | null) {
  if (!filename || filename in ankiMedia.value) return;
  ankiMedia.value = { ...ankiMedia.value, [filename]: null };
  try {
    const url = await anki.retrieveMediaDataUrl(filename);
    ankiMedia.value = { ...ankiMedia.value, [filename]: url };
  } catch {
    // Leave null: the preview falls back to a placeholder.
  }
}

function stopOldAudio() {
  oldAudioEl?.pause();
  oldAudioEl = null;
  playingOldAudio.value = false;
}

function stopPreview() {
  stopOldAudio();
  if (playerStore.isPreview) playerStore.hidePlayer();
}

function toggleOldAudio() {
  const file = oldCard.value?.audioFile;
  const url = file ? ankiMedia.value[file] : null;
  if (!url) return;
  if (playingOldAudio.value) {
    stopOldAudio();
    return;
  }
  stopPreview();
  const audio = new Audio(url);
  oldAudioEl = audio;
  audio.volume = playerStore.volume;
  audio.playbackRate = playerStore.playbackRate;
  const finish = () => {
    if (oldAudioEl === audio) stopOldAudio();
  };
  audio.addEventListener('ended', finish, { once: true });
  audio.addEventListener('error', finish, { once: true });
  playingOldAudio.value = true;
  void audio.play().catch(finish);
}

/** True when the update writes this part of the card; without a live note everything shown is new. */
function willReplace(kind: PreviewKind): boolean {
  return !oldCard.value || replacedKinds.value.has(kind);
}

/** Lapses first (why the word is here), then level and frequency. */
function wordMeta(item: LeechWordItem): string[] {
  const parts: string[] = [];
  if (item.lapses > 0) parts.push(t('vocabulary.wordsTable.lapsesCount', { n: item.lapses }));
  else if (item.isLeech) parts.push(t('vocabulary.wordsTable.leechBadge'));
  if (item.jlpt) parts.push(item.jlpt);
  if (item.rank) parts.push(`#${formatNumber(item.rank)}`);
  if ((activeSnapshot.value?.suspendedCardIds.length ?? item.suspendedCount) > 0) parts.push(t('mining.leeches.suspendedBadge'));
  return parts;
}

const activeNoteHasLeechTag = computed(() =>
  Boolean(activeSnapshot.value?.tags.some((tag) => tag.toLowerCase() === 'leech')),
);

const activeNoteSuspendedCount = computed(() => activeSnapshot.value?.suspendedCardIds.length ?? 0);

const activeUndoRecord = computed<LeechUndoRecord | null>(() => {
  const item = selectedItem.value;
  if (!item) return null;
  return undoFor(item) ?? null;
});

/** Why the Rescue button cannot run, or null when it can. Drives the button label so the reader always knows the next step. */
const rescueBlocker = computed<'offline' | 'mobile' | 'noFields' | 'loadingNote' | 'noNote' | 'noClip' | null>(() => {
  const item = selectedItem.value;
  if (!item) return 'noClip';
  if (isMobile.value) return 'mobile';
  if (checkingAnki.value) return 'loadingNote';
  if (!ankiConnected.value) return 'offline';
  if (sentenceMappedFields.value.length === 0) return 'noFields';
  if (loadingNoteForWord.value === item.wordId) return 'loadingNote';
  if (!activeNoteId.value || !activeSnapshot.value) return 'noNote';
  if (!selectedClip.value || compatibleMappedFields.value.length === 0) return 'noClip';
  return null;
});

const account = userStore();
const rescueQuota = ref<RescueQuota | null>(null);
const unlimited = computed(() => isSmartSearchFilterAllowed(rescueQuota.value ?? vocabOverview.value?.access));
const exhausted = computed(() => rescueQuota.value?.remaining === 0 && !updatingAnki.value);
const resetDate = computed(() => rescueQuota.value
  ? new Date(rescueQuota.value.resetAtUtc).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' })
  : '');
let quotaRequest = 0;

async function refreshQuota() {
  if (!drawerOpen.value || updatingAnki.value || disposed) return;
  const request = ++quotaRequest;
  // A failed read never blocks browsing. The write path always checks the server again.
  const status = await requestRescueQuota().catch(() => null);
  if (request === quotaRequest) rescueQuota.value = status;
}

watch([drawerOpen, () => account.userId], ([open], previous) => {
  if (previous?.[1] !== account.userId) rescueQuota.value = null;
  if (open) void refreshQuota();
  else quotaRequest++;
});
watch([drawerOpen, rescueQuota], ([open, quota], _, cleanup) => {
  if (!open || !quota || isSmartSearchFilterAllowed(quota)) return;
  const delay = Date.parse(quota.resetAtUtc) - Date.now();
  if (delay > 0) {
    const timer = setTimeout(refreshQuota, delay + 500);
    cleanup(() => clearTimeout(timer));
  }
});

const canRescue = computed(
  () => !exhausted.value && rescueBlocker.value === null && selectedFieldKeys.value.length > 0 && !updatingAnki.value,
);

function isPlayingSegment(publicId: string): boolean {
  return playerStore.isPreview && (playerStore.isPlaying || playerStore.isBuffering)
    && playerStore.currentResult?.segment.publicId === publicId;
}

function playClip(result: SearchResult) {
  stopOldAudio();
  playerStore.playPreview(result);
}

function toggleCurrentClip() {
  const clip = selectedClip.value;
  if (!clip || clipIsBlurred.value) return;
  if (willReplace('audio')) playClip(clip.result);
  else toggleOldAudio();
}

function previewSelection() {
  stopPreview();
  const clip = selectedClip.value;
  if (autoplay.value && clip && !clipIsBlurred.value) playClip(clip.result);
}

function cycleClip(delta: number) {
  if (locked.value) return;
  const item = selectedItem.value;
  if (!item || item.clips.length <= 1) return;
  const current = clipIndexByWord.value[item.wordId] ?? 0;
  const next = (current + delta + item.clips.length) % item.clips.length;
  clipIndexByWord.value = { ...clipIndexByWord.value, [item.wordId]: next };
  previewSelection();
}

function goTo(index: number) {
  if (index < 0 || index > sessionItems.value.length || index === currentIndex.value) return;
  currentIndex.value = index;
  previewSelection();
}

function nextWord() {
  goTo(currentIndex.value + 1);
}

function prevWord() {
  goTo(currentIndex.value - 1);
}

function skipWord() {
  if (!locked.value) nextWord();
}

function loadPreferences() {
  if (!import.meta.client) return;
  try {
    autoplay.value = localStorage.getItem(AUTOPLAY_STORAGE_KEY) !== 'off';
  } catch {
    // Storage disabled: keep the default.
  }
}

function toggleAutoplay() {
  autoplay.value = !autoplay.value;
  if (import.meta.client) {
    try {
      localStorage.setItem(AUTOPLAY_STORAGE_KEY, autoplay.value ? 'on' : 'off');
    } catch {
      // ignore
    }
  }
}

function summarizeAnkiField(raw: string | undefined): { text: string; hasAudio: boolean; hasImage: boolean } {
  const val = raw ?? '';
  const hasAudio = /\[sound:[^\]]+\]/i.test(val);
  const hasImage = /<img\b/i.test(val);
  const text = val
    .replace(/\[sound:[^\]]+\]/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return { text, hasAudio, hasImage };
}

/** Split the clip sentence so the leech word can be drawn as a highlight. Prefers token dictionary forms so inflected verbs still match. */
function sentenceParts(item: LeechWordItem, clip: LeechClipItem): Array<{ text: string; hit: boolean }> {
  const text = clip.result.segment.textJa.content;
  const tokens = clip.result.segment.textJa.tokens ?? [];
  const ranges: Array<{ b: number; e: number }> = tokens
    .filter((tok) => tok.d === item.headword || tok.s === item.headword)
    .map((tok) => ({ b: tok.b, e: tok.e }));
  if (ranges.length === 0) {
    let from = 0;
    while (item.headword && from < text.length) {
      const at = text.indexOf(item.headword, from);
      if (at < 0) break;
      ranges.push({ b: at, e: at + item.headword.length });
      from = at + item.headword.length;
    }
  }
  if (ranges.length === 0) return [{ text, hit: false }];
  ranges.sort((a, b) => a.b - b.b);
  const parts: Array<{ text: string; hit: boolean }> = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.b < cursor || r.e > text.length) continue;
    if (r.b > cursor) parts.push({ text: text.slice(cursor, r.b), hit: false });
    parts.push({ text: text.slice(r.b, r.e), hit: true });
    cursor = r.e;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
  return parts;
}

function proposedFieldPreview(template: string, clip: SearchResult): string {
  const parts: string[] = [];
  if (
    template.includes('{sentence-jp}') ||
    template.includes('{content_jp_highlight}') ||
    template.includes('{sentence-furigana}')
  ) {
    parts.push(clip.segment.textJa.content);
  }
  if (template.includes('{sentence-en}') && clip.segment.textEn?.content) {
    parts.push(clip.segment.textEn.content);
  }
  if (template.includes('{sentence-es}') && clip.segment.textEs?.content) {
    parts.push(clip.segment.textEs.content);
  }
  if (template.includes('{sentence-audio}')) parts.push(t('mining.leeches.previewAudio'));
  if (template.includes('{image}')) parts.push(t('mining.leeches.previewImage'));
  if (template.includes('{sentence-info}')) {
    parts.push(`${mediaName(clip.media)} · Ep. ${clip.segment.episode}`);
  }
  return parts.join(' · ') || template;
}

async function loadUndoRecords() {
  const records = await readWithTimeout(() => listLeechUndos(), 2500);
  const byWord: Record<number, LeechUndoRecord> = {};
  const byNote: Record<number, LeechUndoRecord> = {};
  for (const rec of records) {
    byWord[rec.wordId] = rec;
    byNote[rec.noteId] = rec;
  }
  undoByWordId.value = { ...byWord, ...undoByWordId.value };
  undoByNoteId.value = { ...byNote, ...undoByNoteId.value };
}

const lapseKey = computed(() => 'nd:health:lapses:' + JSON.stringify([account.userId, anki.activeProfile?.id]));
function validThreshold(n: number) {
  return Number.isInteger(n) && n >= 1 && n <= 50;
}
function savedThreshold() {
  try {
    const value = Number(localStorage.getItem(lapseKey.value));
    if (validThreshold(value)) return value;
  } catch { /* Preferences can be disabled. */ }
  return DEFAULT_LAPSES;
}
function changeThreshold(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = input.valueAsNumber;
  if (!validThreshold(value)) {
    input.value = String(minimumLapses.value);
    return;
  }
  if (value === minimumLapses.value) return;
  minimumLapses.value = value;
  try {
    localStorage.setItem(lapseKey.value, String(value));
  } catch { /* Keep the session setting. */ }
  // An imported page for the previous threshold must not replace the new queue.
  if (!live.value) {
    generation++;
    fallbackPending = false;
    loadingMore.value = false;
    loading.value = true;
  }
  void checkAnkiConnection();
}

const scope = computed(() => ({
  decks: vocabOverview.value?.ankiConfig?.decks_query ?? '',
  word: vocabOverview.value?.ankiConfig?.word_field || anki.activeProfile?.key || 'Expression',
  reading: vocabOverview.value?.ankiConfig?.reading_field || 'Reading',
  threshold: minimumLapses.value,
}));
const cacheKey = computed(() => 'nd:leeches:1:' + JSON.stringify([
  account.userId, anki.activeProfile?.id, anki.activeProfile?.serverAddress, scope.value,
]));
const sessionKey = computed(() => JSON.stringify([cacheKey.value, anki.activeProfile?.model, anki.activeProfile?.fields]));
function recentSession() {
  const session = healthSession.value;
  return session?.key === sessionKey.value && session.started > Date.now() - 5 * 60_000 ? session : null;
}
const restoredTable = shallowRef<HealthSession['table']>();
const hiddenNotes = new Set<number>();
let refreshId = 0;
let disposed = false;

function showIndex(index: LeechIndex, snapshots: Record<number, AnkiNoteSnapshot> = {}) {
  const previous = new Map(items.value.map(item => [item.ankiNoteId, item]));
  const selected = selectedItem.value?.ankiNoteId;
  if (!live.value && drawerOpen.value) closeEditor();
  live.value = true;
  lastChecked.value = index.updatedAt;
  noteSnapshotByNoteId.value = snapshots;
  metadata.value = Object.fromEntries(index.rows.map(row => {
    const lastLapse = dated.get(row.noteId) ?? row.details.lastLapse;
    return [row.noteId, lastLapse ? { ...row.details, lastLapse } : row.details];
  }));
  items.value = index.rows.filter(row => !hiddenNotes.has(row.noteId)).map(row => {
    const old = previous.get(row.noteId);
    const keep = old?.headword === row.headword ? old : null;
    return Object.assign(keep ?? {}, {
      // Negative IDs keep note-based rows distinct from dictionary IDs.
      wordId: -row.noteId, ankiNoteId: row.noteId, headword: row.headword, reading: row.reading ?? keep?.reading ?? null,
      lapses: row.lapses, isLeech: row.isLeech, suspendedCount: row.suspendedCount, cardCount: row.cardCount,
      state: keep?.state ?? 'unknown', gloss: keep?.gloss ?? '', rank: keep?.rank ?? null, jlpt: keep?.jlpt ?? null,
      dictionaryId: keep?.dictionaryId, lookedUp: keep?.lookedUp, clips: keep?.clips ?? [], fetched: keep?.fetched, busy: keep?.busy,
    });
  });
  total.value = items.value.length;
  nextOffset.value = total.value;
  if (selected && drawerOpen.value) {
    const position = sessionItems.value.findIndex(item => item.ankiNoteId === selected);
    if (position < 0) closeEditor();
    else currentIndex.value = position;
  }
  hasAnkiSource.value = true;
  loadError.value = false;
  loading.value = false;
}

async function checkAnkiConnection(force = false, initialPermission?: Promise<unknown>) {
  if (checkingAnki.value || locked.value || disposed) return;
  const id = ++refreshId;
  const key = cacheKey.value;
  const stale = () => disposed || refreshId !== id || key !== cacheKey.value;
  checkingAnki.value = true;
  let shownRows = 0;
  let finishQueue: ((snapshots: Record<number, AnkiNoteSnapshot> | null) => void) | undefined;
  try {
    if (!isMobile.value && await (initialPermission ??
      readWithTimeout(signal => anki.requestPermission(signal), 4000)) === 'granted') {
      if (stale()) return;
      // Once Anki grants access, a slow scan is not a reason to fetch the imported queue.
      clearTimeout(fallbackTimer);
      if (live.value) ankiConnected.value = true;
      const session: HealthSession = (!force && recentSession()) || {
        key: sessionKey.value, started: 0, rows: new Map(), snapshots: {}, otherNotes: new Map(),
      };
      dated.clear();
      historyGeneration.value++;
      const result = await scanLeeches({ ...scope.value, deferReviews: true, visibleNotes }, (action, params, options) =>
        readWithTimeout(signal => anki.executeAction(action, params, { ...options, signal })), stale,
        (rows, snapshots, completed, count) => {
          if (queueScan.value) queueScan.value.completed = completed;
          scanProgress.value = formatNumber(completed) + ' / ' + formatNumber(count);
          // Publish the first matches for either tab even when the first batch only
          // contained the other kind. Do not replace a complete cached collection.
          const newMatches = !lastChecked.value && rescueTab.value !== 'rescued' && !showCards.value && queue.value.length < PAGE_SIZE &&
            rows.slice(shownRows).some(row => row.isLeech === (rescueTab.value === 'leeches'));
          if (live.value && !newMatches) {
            inFlightNotes = snapshots;
            publishVisibleNotes();
            return;
          }
          // Keep an existing complete index while refreshing. Never cache a partial scan.
          if (!rows.length || drawerOpen.value) return;
          generation++;
          loadingMore.value = false;
          shownRows = rows.length;
          showIndex({ rows, updatedAt: 0 }, { ...snapshots });
          ankiConnected.value = true;
        }, ids => {
          // Start the model scan as soon as we know which notes the queue owns.
          // It can fetch the rest without ever asking for a queue note twice.
          if (stale()) return;
          const ready = new Promise<Record<number, AnkiNoteSnapshot> | null>(resolve => { finishQueue = resolve; });
          queueScan.value = shallowReactive({ ids: new Set(ids), ready, session, direct: 0, completed: 0 });
        }, session);
      if (stale()) return;
      if (result) {
        if (!live.value) generation++;
        loadingMore.value = false;
        const index = { rows: result.rows, updatedAt: Date.now() };
        saveLeechIndex(key, index);
        session.dates = dated;
        healthSession.value = session;
        showIndex(index, result.snapshots);
        finishQueue?.(result.snapshots);
        ankiConnected.value = true;
        return;
      }
      // Legacy imports can still use individual note inspection.
      ankiConnected.value = !live.value;
    } else if (!stale()) ankiConnected.value = false;
  } catch {
    if (!stale()) ankiConnected.value = false;
  } finally {
    finishQueue?.(null);
    if (id === refreshId && !disposed) {
      checkingAnki.value = false;
      inFlightNotes = null;
      queueScan.value = null;
      scanProgress.value = '';
      if (stale()) void checkAnkiConnection();
      else if (!live.value && loading.value && !fallbackPending) await loadLeeches();
    }
  }
}

function retryLoading() {
  loading.value = true;
  loadError.value = false;
  if (checkingAnki.value) void loadLeeches();
  else void checkAnkiConnection();
}

function refreshOnReturn() {
  if (!document.hidden && rescueTab.value !== 'settings' && !syncing.value) void checkAnkiConnection();
}

function updateLocalNote(snap: AnkiNoteSnapshot) {
  noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, [snap.noteId]: snap };
  changedNote.value = snap;
  // The next automatic refresh must verify the changed note even after undo.
  if (healthSession.value) {
    healthSession.value.table = undefined;
    healthSession.value.snapshots[snap.noteId] = snap;
    healthSession.value.rows.delete(snap.noteId);
  }
  healthSession.value?.otherNotes.delete(snap.noteId);
  if (!live.value) return;
  const item = items.value.find(row => row.ankiNoteId === snap.noteId);
  const index = readLeechIndex(cacheKey.value);
  const saved = index?.rows.find(row => row.noteId === snap.noteId);
  const changes = {
    suspendedCount: snap.suspendedCardIds.length,
    isLeech: snap.tags.some(tag => tag.toLowerCase() === 'leech'),
  };
  if (item) Object.assign(item, changes);
  if (index && saved) {
    Object.assign(saved, changes);
    saveLeechIndex(cacheKey.value, index);
  }
}

async function inspectNoteForItem(item: LeechWordItem) {
  if (!ankiConnected.value) return;
  if (live.value) {
    // The selected row may be far beyond the current batch of a large collection.
    const id = item.ankiNoteId;
    if (!id || !checkingAnki.value || noteSnapshotByNoteId.value[id]) return;
    const refresh = refreshId;
    const key = cacheKey.value;
    try {
      const snap = await readWithTimeout(signal => anki.getNoteSnapshot(id, signal));
      if (!disposed && refresh === refreshId && checkingAnki.value && key === cacheKey.value &&
          snap?.noteId === id && !noteSnapshotByNoteId.value[id]) {
        noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, [id]: snap };
      }
    } catch {
      // The full scan can still supply this note.
    }
    return;
  }
  if (!anki.activeProfile) return;
  if (loadingNoteForWord.value === item.wordId) return;

  loadingNoteForWord.value = item.wordId;
  try {
    let noteId: number | null = item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId] ?? null;
    if (!noteId) {
      noteId = await anki.findNoteForLeech(item.headword, {
        preferredField: vocabOverview.value?.ankiConfig?.word_field ?? anki.activeProfile.key ?? null,
        decksQuery: vocabOverview.value?.ankiConfig?.decks_query ?? null,
      });
    }
    resolvedNoteIdByWord.value = { ...resolvedNoteIdByWord.value, [item.wordId]: noteId };

    if (noteId && !(noteId in noteSnapshotByNoteId.value)) {
      const snap = await anki.getNoteSnapshot(noteId);
      noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, [noteId]: snap };
    }
  } catch {
    // Non-fatal: Anki may have been closed since initial connect check.
  } finally {
    if (loadingNoteForWord.value === item.wordId) {
      loadingNoteForWord.value = null;
    }
  }
}

async function fetchPage(offset: number): Promise<LeechRescueResponse> {
  return readWithTimeout(signal => $fetch<LeechRescueResponse>('/v1/user/vocabulary/leeches', {
    signal,
    retry: 0,
    query: {
      filter: 'all',
      minLapses: minimumLapses.value,
      watchedOnly: 'false',
      limit: PAGE_SIZE,
      offset,
      clipsPerWord: 4,
    },
  }), 12000);
}

let generation = 0;
async function loadLeeches() {
  fallbackPending = true;
  const request = ++generation;
  loadingMore.value = false;
  stopPreview();
  drawerOpen.value = false;
  latestUndo.value = null;
  loading.value = true;
  loadError.value = false;
  try {
    const res = await fetchPage(0);
    if (request !== generation) return;
    total.value = res.total;
    hasAnkiSource.value = res.hasAnkiSource;
    items.value = res.items;
    nextOffset.value = res.items.length;
    currentIndex.value = 0;
  } catch (error) {
    if (request !== generation) return;
    loadError.value = true;
    handleApiError('mining.leeches.load', error, { toastKey: false });
  } finally {
    if (request === generation) {
      fallbackPending = false;
      loading.value = false;
    }
  }
}

/** Load additional results without changing an open session. */
async function maybeLoadMore() {
  if (loadingMore.value || loading.value) return;
  if (nextOffset.value >= total.value) return;

  const request = generation;
  loadingMore.value = true;
  try {
    const res = await fetchPage(nextOffset.value);
    if (request !== generation) return;
    const seen = new Set(items.value.map((i) => i.wordId));
    const fresh = res.items.filter((i) => !seen.has(i.wordId));
    items.value = [...items.value, ...fresh];
    nextOffset.value += res.items.length;
    total.value = res.total;
    if (res.items.length === 0) total.value = items.value.length;
  } catch (error) {
    handleApiError('mining.leeches.load', error, { toastKey: false });
  } finally {
    if (request === generation) loadingMore.value = false;
  }
}

async function loadMoreClips(item: LeechWordItem, background = false) {
  if (loadingMoreClipsFor.value.has(item.wordId)) return;
  const request = generation;
  loadingMoreClipsFor.value.add(item.wordId);
  try {
    const excludeSegmentIds = item.clips.map((c) => c.result.segment.publicId);
    const res = await readWithTimeout(signal => $fetch<{ clips: LeechClipItem[]; busy: boolean }>('/v1/user/vocabulary/leeches/clips', {
      signal,
      method: 'POST',
      body: {
        wordId: item.dictionaryId ?? (item.wordId > 0 ? item.wordId : undefined),
        headword: item.headword,
        watchedOnly: false,
        limit: 4,
        excludeSegmentIds,
      },
    }), 12000);
    if (generation !== request) return;
    item.busy = res.busy;
    if (!res.clips.length) {
      if (background) return;
      if (res.busy) useToastInfo(t('mining.leeches.busyNotice'));
      else if (item.clips.length) useToastInfo(t('mining.leeches.noMoreClips'));
      return;
    }
    const prevCount = item.clips.length;
    item.clips.push(...res.clips);
    clipIndexByWord.value = { ...clipIndexByWord.value, [item.wordId]: prevCount };
    if (selectedItem.value?.wordId === item.wordId) previewSelection();
  } catch (error) {
    item.busy = true;
    if (!background) handleApiError('mining.leeches.moreClips', error);
  } finally {
    loadingMoreClipsFor.value.delete(item.wordId);
  }
}

function toggleFieldKey(key: string) {
  if (selectedFieldKeys.value.includes(key)) {
    selectedFieldKeys.value = selectedFieldKeys.value.filter((k) => k !== key);
  } else {
    selectedFieldKeys.value = [...selectedFieldKeys.value, key];
  }
}

async function applyAnkiUpdate() {
  const item = selectedItem.value;
  const clip = selectedClip.value;
  const noteId = activeNoteId.value;
  if (!item || !clip || !noteId || !canRescue.value || activeUndoRecord.value || locked.value) return;

  updatingAnki.value = true;
  const request = ++quotaRequest;
  const key = cacheKey.value;
  let id = '';
  let reserved = false;
  let written = false;
  try {
    id = crypto.randomUUID();
    const options = {
      noteId,
      wordId: item.dictionaryId ?? item.wordId,
      headword: item.headword,
      sentence: clip.result,
      allowedFieldKeys: selectedFieldKeys.value,
      removeLeechTag: removeLeechTag.value,
      unsuspendCards: unsuspendCards.value,
    };
    let status: RescueQuota;
    try {
      status = await requestRescueQuota({ action: 'reserve', id });
    } catch {
      // A timeout can occur after the server debited this id, before Anki was called.
      void requestRescueQuota({ action: 'release', id }).catch(() => {});
      useToastError(t('cardHealth.quotaError'));
      return;
    }
    if (request === quotaRequest) rescueQuota.value = status;
    if (!status.allowed) {
      if (status.remaining !== 0) useToastError(t('cardHealth.quotaError'));
      return;
    }
    reserved = !isSmartSearchFilterAllowed(status);
    if (disposed || key !== cacheKey.value || activeNoteId.value !== noteId || selectedClip.value !== clip) return;
    const record = await anki.updateLeechNote(options);
    if (!record) {
      useToastError(t('mining.leeches.updateFailed'));
      return;
    }
    written = true;
    if (reserved) void requestRescueQuota({ action: 'confirm', id }).catch(() => {});
    await saveLeechUndo(record);
    undoByWordId.value = { ...undoByWordId.value, [item.wordId]: record };
    undoByNoteId.value = { ...undoByNoteId.value, [noteId]: record };

    latestUndo.value = record;
    const partial = (removeLeechTag.value && activeNoteHasLeechTag.value && !record.removedLeechTag)
      || (unsuspendCards.value && activeNoteSuspendedCount.value > 0 && !record.unsuspendedCardIds.length);
    if (partial) useToastError(t('mining.leeches.partialUpdate'));
    else nextWord();
    void anki
      .getNoteSnapshot(noteId)
      .then((freshSnap) => {
        if (freshSnap && undoByNoteId.value[noteId]?.updatedAt === record.updatedAt) updateLocalNote(freshSnap);
      })
      .catch(() => {});

    usePostHog()?.capture('mining_leech_rescued', {
      action: 'updated_note',
      watched_match: clip.watchedMatch,
      removed_leech_tag: record.removedLeechTag,
      unsuspended: record.unsuspendedCardIds.length > 0,
    });
  } catch (error) {
    handleApiError('mining.leeches.updateAnki', error, { toastKey: 'mining.leeches.updateFailed' });
  } finally {
    if (reserved && !written) {
      const status = await requestRescueQuota({ action: 'release', id }).catch(() => null);
      if (request === quotaRequest) rescueQuota.value = status;
      if (!status) useToastError(t('cardHealth.refundError'));
    }
    updatingAnki.value = false;
  }
}

async function revertAnkiUpdate(record: LeechUndoRecord) {
  if (locked.value || checkingAnki.value || !ankiConnected.value) return;
  revertingNoteId.value = record.noteId;
  try {
    if (!await anki.revertLeechNote(record)) {
      useToastError(t('mining.leeches.revertFailed'));
      return;
    }
    await deleteLeechUndo(record.noteId);
    if (latestUndo.value?.noteId === record.noteId) latestUndo.value = null;
    const nextWordMap = { ...undoByWordId.value };
    delete nextWordMap[record.wordId];
    undoByWordId.value = nextWordMap;
    const nextNoteMap = { ...undoByNoteId.value };
    delete nextNoteMap[record.noteId];
    undoByNoteId.value = nextNoteMap;

    const freshSnap = await anki.getNoteSnapshot(record.noteId).catch(() => null);
    if (freshSnap) {
      updateLocalNote(freshSnap);
    }
    if (live.value && !items.value.some(item => item.ankiNoteId === record.noteId)) {
      void nextTick(() => checkAnkiConnection());
    }
    useToastSuccess(t('mining.leeches.revertSuccess', { word: record.headword }));
  } catch (error) {
    handleApiError('mining.leeches.revertAnki', error, { toastKey: 'mining.leeches.revertFailed' });
  } finally {
    revertingNoteId.value = null;
  }
}

async function openInAnki(noteId: number) {
  try {
    await anki.guiBrowse(`nid:${noteId}`);
  } catch (error) {
    handleApiError('mining.leeches.openAnki', error);
  }
}

async function handleMarkWord(wordId: number, state: 'known' | 'ignored') {
  if (locked.value) return;
  markingWordId.value = wordId;
  try {
    const row = items.value.find(item => item.wordId === wordId);
    const dictionaryId = row?.dictionaryId ?? wordId;
    if (dictionaryId <= 0 || (live.value && !ankiConnected.value)) return;
    await markWord(dictionaryId, state);
    if (state === 'ignored' && row?.ankiNoteId) hiddenNotes.add(row.ankiNoteId);
    useToastSuccess(state === 'known' ? t('mining.leeches.markedKnown') : t('mining.leeches.markedIgnored'));
    if (state === 'ignored') {
      stopPreview();
      const idx = session.value.indexOf(wordId);
      items.value = items.value.filter((i) => i.wordId !== wordId);
      total.value = Math.max(0, total.value - 1);
      nextOffset.value = Math.max(0, nextOffset.value - 1);
      if (idx >= 0 && idx < currentIndex.value) currentIndex.value -= 1;
      if (!items.value.length) { drawerOpen.value = false; if (!live.value) void loadLeeches(); }
    } else {
      items.value = items.value.map((i) => (i.wordId === wordId ? { ...i, state: 'known' } : i));
      nextWord();
    }
  } catch (error) {
    handleApiError('mining.leeches.markWord', error);
  } finally {
    markingWordId.value = null;
  }
}

function restartFeed() {
  goTo(0);
}

function revealClip() {
  const clip = selectedClip.value;
  if (!clip) return;
  const next = new Set(revealedSegments.value);
  next.add(clip.result.segment.publicId);
  revealedSegments.value = next;
}

// --- Keyboard & gestures -------------------------------------------------

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el.isContentEditable;
}

function onKeydown(event: KeyboardEvent) {
  if (!drawerOpen.value || locked.value || (event.repeat && event.key === 'Enter')) return;
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  if (isTypingTarget(event.target)) return;
  if (event.target instanceof Element && event.target.closest('summary, a')) return;
  if (!selectedItem.value) {
    if (isFeedEnd.value && (event.key === 'ArrowUp' || event.key === 'k')) {
      event.preventDefault();
      prevWord();
    }
    return;
  }
  switch (event.key) {
    case 'ArrowDown':
    case 'j':
      event.preventDefault();
      skipWord();
      break;
    case 'ArrowUp':
    case 'k':
      event.preventDefault();
      prevWord();
      break;
    case 'ArrowRight':
    case 'l':
      event.preventDefault();
      cycleClip(1);
      break;
    case 'ArrowLeft':
    case 'h':
      event.preventDefault();
      cycleClip(-1);
      break;
    case ' ':
      if ((event.target as HTMLElement | null)?.tagName === 'BUTTON') return;
      event.preventDefault();
      toggleCurrentClip();
      break;
    case 'Enter':
      if ((event.target as HTMLElement | null)?.tagName === 'BUTTON') return;
      event.preventDefault();
      if (activeUndoRecord.value) nextWord();
      else if (canRescue.value) void applyAnkiUpdate();
      break;
    case 'm':
      event.preventDefault();
      void handleMarkWord(selectedItem.value.wordId, 'known');
      break;
    case 'x':
      event.preventDefault();
      void handleMarkWord(selectedItem.value.wordId, 'ignored');
      break;
  }
}

watch(
  [activeNoteId, compatibleMappedFields],
  ([noteId, fields], [previousId]) => {
    const available = fields.map(field => field.key);
    selectedFieldKeys.value = noteId && noteId === previousId
      ? selectedFieldKeys.value.filter(key => available.includes(key))
      : available;
  },
  { immediate: true },
);

// Never leave audio playing after its inline controls disappear.
watch(rescueTab, stopPreview);

watch(oldCard, (card) => {
  if (!card) return;
  void loadAnkiMedia(card.imageFile);
  void loadAnkiMedia(card.audioFile);
});

watch([selectedItem, ankiConnected], ([item, connected]) => {
  if (item && live.value && !item.fetched) {
    item.fetched = true;
    void loadMoreClips(item, true);
  }
  if (item && connected) {
    void inspectNoteForItem(item);
  }
});

onMounted(async () => {
  if (import.meta.client) {
    isMobile.value = isMobileBrowser(navigator.userAgent);
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('focus', refreshQuota);
  }
  loadPreferences();
  minimumLapses.value = savedThreshold();
  fallbackTimer = setTimeout(() => {
    if (!disposed && loading.value && !live.value && !fallbackPending) void loadLeeches();
  }, 1500);
  // Permission and the vocabulary overview are independent. Do not serialize the two reads.
  const permission = isMobile.value ? undefined :
    readWithTimeout(signal => anki.requestPermission(signal), 4000).catch(() => null);
  const undoReady = loadUndoRecords().catch(() => null);
  if (!vocabOverview.value) await readWithTimeout(() => loadOverview(), 3000).catch(() => null);
  if (disposed) return;
  const cached = readLeechIndex(cacheKey.value);
  if (cached) {
    generation++;
    const recent = recentSession();
    if (recent) {
      restoredTable.value = recent.table;
      for (const [id, date] of recent.dates ?? []) dated.set(id, date);
    }
    showIndex(cached, recent?.snapshots);
    // Let the sorted table report its visible IDs before starting the first batch.
    await nextTick();
  }
  window.addEventListener('focus', refreshOnReturn);
  document.addEventListener('visibilitychange', refreshOnReturn);
  initializing.value = false;
  await Promise.allSettled([checkAnkiConnection(false, permission), undoReady]);
});

onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(fallbackTimer);
  for (const read of pendingReads) read.abort();
  generation++;
  window.removeEventListener('focus', refreshOnReturn);
  document.removeEventListener('visibilitychange', refreshOnReturn);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('focus', refreshQuota);
  stopPreview();
});
</script>

<template>
  <div data-testid="leech-rescue-page">
    <header class="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="text-2xl font-semibold tracking-tight text-ink">{{ t('mining.tabs.leeches') }}</h1>
        <span v-if="live && suspendedCount" class="text-sm tabular-nums text-ink-muted" data-testid="suspended-count">
          {{ t('mining.leeches.suspendedTotal', { n: formatNumber(suspendedCount) }) }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button v-if="!isMobile" type="button" class="nd-btn" :title="lastChecked ? t('connections.tracker.lastSynced', { date: new Date(lastChecked).toLocaleString(locale) }) : undefined"
          :disabled="syncing || metadataLoading || locked" @click="checkAnkiConnection(true)">
          <span class="size-2 shrink-0 rounded-full" :class="ankiConnected ? 'bg-emerald-400' : 'bg-ink-faint'" />
          {{ syncing ? (syncLabel ? 'Anki' : t('vocabulary.ankiDetect.checking')) : ankiConnected ? t('mining.leeches.ankiOnline') : t('mining.leeches.ankiOffline') }}
          <span v-if="syncing" class="tabular-nums" data-testid="health-progress" role="status" :aria-label="t('common.loading')">{{ syncLabel }}</span>
          <UiBaseIcon :path="mdiRefresh" size="14" :class="{ 'animate-spin': syncing }" />
        </button>
      </div>
    </header>

    <nav class="health-tabs nd-settings-segments mb-4 flex-wrap" :aria-label="t('mining.tabs.leeches')">
      <button v-for="tab in rescueTabs" :key="tab.id" type="button" :data-testid="'tab-' + tab.id"
        :aria-pressed="rescueTab === tab.id" @click="rescueTab = tab.id">
        {{ tab.label }}
        <span v-if="tab.count != null && ((tab.id !== 'leeches' && tab.id !== 'risk') || (!loading && !loadError && !partialCount))"
          class="ms-1 rounded bg-surface-lift px-1.5 tabular-nums">{{ formatNumber(tab.count) }}</span>
      </button>
      <button type="button" data-testid="tab-settings" :aria-pressed="rescueTab === 'settings'" @click="rescueTab = 'settings'">
        <UiBaseIcon :path="mdiCogOutline" size="15" />{{ t('navbar.buttons.settings') }}
      </button>
    </nav>

    <p v-if="rescueTab === 'rescued'" class="mb-3 text-sm text-ink-muted">{{ t('mining.leeches.historyHint') }}</p>
    <CardHealthChecks v-show="showCards || rescueTab === 'rescued' || (!loading && !loadError && queue.length)"
      :data-testid="rescueTab === 'rescued' ? 'rescued-history' : 'health-checks'"
      :indexing="connecting" :awaiting-source="awaitingSource" :queue-scan="queueScan" :restored-table="restoredTable" :offline="!ankiConnected && !connecting" @progress="auditProgress = $event"
      :view="rescueTab" :decks="scope.decks" :account="account.userId" :changed-note="changedNote"
      :vocabulary-revision="vocabOverview?.revision" :can-check-difficulty="unlimited" :known="vocabOverview?.counts?.known ?? 0" :mobile="isMobile"
      :reviews="reviews" :snapshots="noteSnapshotByNoteId" :snapshot-time="lastChecked" :undo-disabled="!ankiConnected || checkingAnki || locked"
      @show-issues="rescueTab = 'issues'" @total="allCardsCount = $event" @issues="issueCount = $event"
      @open="openInAnki" @review="openEditor" @undo="undoReview"
      @visible="visiblePage" @stop="stopPreview">
      <template #preferences>
        <section class="nd-settings-section">
          <h3 class="nd-settings-section-label">{{ t('mining.leeches.frequentLapses') }}</h3>
          <div class="nd-settings-group">
            <label class="nd-settings-item flex items-center justify-between gap-4">
              <span>
                <span class="nd-settings-row-title block">{{ t('mining.leeches.minimumLapses') }}</span>
                <span class="nd-settings-row-desc block">{{ t('mining.leeches.minimumLapsesHint') }}</span>
              </span>
              <input type="number" min="1" max="50" step="1" :disabled="auditProgress !== null" :value="minimumLapses" data-testid="minimum-lapses"
                class="nd-input !h-9 !w-20 shrink-0 text-center tabular-nums" @change="changeThreshold"
                @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />
            </label>
          </div>
        </section>
      </template>
    </CardHealthChecks>

    <template v-if="rescueTab === 'leeches' || rescueTab === 'risk' ||
      ((rescueTab === 'cards' || rescueTab === 'issues') && !connecting && !loading && !ankiConnected && !items.length && !historyRecords.length)">
      <!-- Loading -->
      <div v-if="awaitingSource || loading" class="leech-panel divide-y divide-line-subtle" :aria-busy="true">
        <div v-for="n in 6" :key="n" aria-hidden="true" class="flex items-center gap-5 px-4 py-4 motion-safe:animate-pulse">
          <div class="flex-1 space-y-2">
            <div class="h-4 w-20 rounded bg-surface-lift" />
            <div class="h-3 w-28 rounded bg-surface-lift" />
          </div>
          <div class="h-3 w-12 rounded bg-surface-lift" />
          <div class="hidden h-10 w-1/3 rounded bg-surface-lift md:block" />
          <div class="size-8 rounded-lg bg-surface-lift" />
        </div>
      </div>

      <!-- Error -->
      <div v-else-if="loadError" class="leech-panel px-5 py-12 text-center">
        <p class="text-sm text-ink-muted">{{ t('mining.leeches.loadError') }}</p>
        <button type="button" class="nd-btn mt-4" @click="retryLoading">
          <UiBaseIcon :path="mdiRefresh" size="15" />
          {{ t('searchContainer.retryButton') }}
        </button>
      </div>

      <CardHealthSetup v-else-if="!items.length && (!hasAnkiSource || (!ankiConnected && showCards))"
        :step="isMobile ? 'mobile' : 'connect'" @retry="retryLoading" />

      <div v-else>
        <template v-if="!queue.length && live && partialCount">
          <button v-if="!checkingAnki" type="button" class="nd-btn" @click="checkAnkiConnection(true)">{{ t('mining.leeches.retryAnki') }}</button>
        </template>
        <div v-else-if="!queue.length && nextOffset >= total" class="leech-panel px-5 py-12 text-center" data-testid="leeches-empty">
          <p class="text-base font-semibold text-ink">{{ rescueTab === 'leeches' ? t('mining.leeches.emptyTitle') : t('mining.leeches.emptyDesc') }}</p>
        </div>
        <div v-else-if="nextOffset < total" class="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
          {{ t('mining.leeches.scope', { n: items.length, total }) }}
          <button type="button" class="nd-btn" :disabled="loadingMore" @click="maybeLoadMore">{{ t('mining.leeches.more') }}</button>
        </div>
      </div>
    </template>

    <CommonBaseModal :open="drawerOpen" transition="nd-drawer" :label="t('mining.tabs.leeches')"
      overlay-class="items-stretch justify-end bg-fixed-scrim/60"
      panel-class="flex h-full w-full max-w-[36rem] flex-col border-s border-line-subtle bg-background shadow-2xl"
      @close="closeEditor">
      <!-- Top drawer bar: uniform 32px controls -->
      <div class="flex items-center justify-between gap-2 border-b border-line-subtle px-5 py-3">
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="nd-btn !h-8 !w-8 !p-0"
            :disabled="locked || currentIndex === 0"
            :title="`${t('mining.leeches.prevWord')} (↑)`"
            :aria-label="t('mining.leeches.prevWord')"
            @click="prevWord"
          >
            <UiBaseIcon :path="mdiChevronLeft" size="16" />
          </button>
          <span class="min-w-[3.5rem] text-center text-xs tabular-nums text-ink-muted">
            {{ t('mining.leeches.position', { n: Math.min(currentIndex + 1, sessionItems.length), total: formatNumber(sessionItems.length) }) }}
          </span>
          <button
            type="button"
            class="nd-btn !h-8 !w-8 !p-0"
            :title="`${t('mining.leeches.nextWord')} (↓)`"
            :aria-label="t('mining.leeches.nextWord')"
            :disabled="locked || isFeedEnd"
            @click="skipWord"
          >
            <UiBaseIcon :path="mdiChevronRight" size="16" />
          </button>
        </div>

        <div class="flex items-center gap-1.5">
          <button type="button" class="nd-btn !h-8 !px-2.5 text-xs" :disabled="locked" @click="closeEditor(); rescueTab = 'rescued'">
            <UiBaseIcon :path="mdiHistory" size="15" />
            {{ t('mining.leeches.history') }}
          </button>
          <button type="button" class="nd-btn !h-8 !w-8 !p-0" :disabled="locked" :aria-label="t('adminLayout.close')" @click="closeEditor">
            <UiBaseIcon :path="mdiClose" size="17" />
          </button>
        </div>
      </div>

      <div
        v-if="latestUndo && !activeUndoRecord"
        role="status"
        class="flex items-center justify-between gap-2 border-b border-emerald-500/20 bg-emerald-500/10 px-5 py-2 text-xs text-emerald-300"
        data-testid="leech-undo-banner"
      >
        <span class="truncate font-medium">{{ latestUndo.headword }} · {{ t('mining.leeches.undoReady') }}</span>
        <button class="nd-btn !h-7 !px-2.5 text-xs shrink-0" type="button" data-testid="leech-undo-btn" :disabled="locked" @click="revertAnkiUpdate(latestUndo)">
          <UiBaseIcon :path="mdiUndoVariant" size="13" />
          {{ t('mining.leeches.revertInAnki') }}
        </button>
      </div>

      <!-- End of feed -->
      <div v-if="isFeedEnd" class="m-5 leech-panel px-6 py-12 text-center" data-testid="leeches-feed-end">
        <p class="text-base font-semibold text-ink">{{ t('mining.leeches.doneTitle') }}</p>
        <p v-if="nextOffset < total" class="mt-1 text-sm text-ink-muted">{{ t('mining.leeches.scope', { n: items.length, total }) }}</p>
        <p v-else class="mt-1 text-sm text-ink-muted">{{ t('mining.leeches.doneDesc') }}</p>
        <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button v-if="nextOffset < total" type="button" class="nd-btn-accent" :disabled="locked || loadingMore" @click="closeEditor(); maybeLoadMore()">{{ t('mining.leeches.more') }}</button>
          <button type="button" class="nd-btn" @click="restartFeed">{{ t('mining.leeches.doneAgain') }}</button>
        </div>
      </div>

      <article v-else-if="selectedItem" class="flex min-h-0 flex-1 flex-col" data-testid="leech-inspector">
        <div ref="editor" class="min-h-0 flex-1 overflow-y-auto">
          <!-- Compact word header -->
          <header class="flex items-start justify-between gap-3 border-b border-line-subtle px-5 py-4">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <h2 class="text-2xl font-semibold tracking-tight text-ink" lang="ja">{{ selectedItem.headword }}</h2>
                <span v-if="selectedItem.reading && selectedItem.reading !== selectedItem.headword" class="text-sm text-ink-muted" lang="ja">
                  {{ selectedItem.reading }}
                </span>
              </div>
              <p v-if="selectedItem.gloss" class="mt-0.5 truncate text-sm text-ink-muted">{{ selectedItem.gloss }}</p>
              <div class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint">
                <template v-for="(part, idx) in wordMeta(selectedItem)" :key="idx">
                  <span v-if="idx > 0" aria-hidden="true">·</span>
                  <span :class="idx === 0 && (selectedItem.lapses > 0 || selectedItem.isLeech) ? 'font-medium text-amber-400' : 'text-ink-muted'">{{ part }}</span>
                </template>
                <template v-if="detailsFor(selectedItem)?.decks.length || detailsFor(selectedItem)?.lastLapse">
                  <span aria-hidden="true">·</span>
                  <span class="truncate">
                    {{ detailsFor(selectedItem)?.decks.join(', ') || '—' }}
                    <template v-if="detailsFor(selectedItem)?.lastLapse"> · {{ lapseDate(detailsFor(selectedItem)?.lastLapse) }}</template>
                  </span>
                </template>
              </div>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <NuxtLink
                v-if="selectedClip"
                :to="examplePath(selectedItem)"
                target="_blank"
                rel="noopener"
                class="nd-btn !h-8 !w-8 !p-0"
                :title="t('mining.leeches.openSearch')"
                :aria-label="t('mining.leeches.openSearch')"
              >
                <UiBaseIcon :path="mdiMagnify" size="16" />
              </NuxtLink>
              <button
                v-if="ankiConnected && activeNoteId"
                type="button"
                class="nd-btn !h-8 !w-8 !p-0"
                :title="t('mining.leeches.openInAnki')"
                :aria-label="t('mining.leeches.openInAnki')"
                @click="openInAnki(activeNoteId)"
              >
                <UiBaseIcon :path="mdiOpenInNew" size="16" />
              </button>
            </div>
          </header>

          <!-- Main body: Current (subtle) -> New (primary card) -> Fields -->
          <div class="flex flex-col gap-5 p-5">
            <!-- Current Anki card (compact secondary card, clean flex layout) -->
            <section class="min-w-0" data-testid="leech-old-card">
              <h3 class="nd-settings-section-label">{{ t('mining.leeches.beforeLabel') }}</h3>

              <div class="rounded-xl border border-line-subtle bg-card/60 p-3.5">
                <template v-if="oldCard">
                  <div class="flex items-start gap-3.5">
                    <div class="leech-frame w-28 shrink-0">
                      <img
                        v-if="oldCard.imageFile && ankiMedia[oldCard.imageFile]"
                        :src="ankiMedia[oldCard.imageFile] ?? undefined"
                        alt=""
                        class="size-full object-cover"
                      />
                      <span v-else class="flex size-full items-center justify-center px-1 text-center text-[11px] text-ink-faint">
                        {{ t('mining.leeches.noImage') }}
                      </span>
                    </div>

                    <div class="min-w-0 flex-1">
                      <p class="text-sm leading-relaxed text-ink" lang="ja">
                        {{ oldCard.sentence || t('mining.leeches.noSentence') }}
                      </p>
                      <p v-if="oldCard.translation" class="mt-0.5 text-xs text-ink-muted">{{ oldCard.translation }}</p>
                      <div class="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          class="nd-btn !h-7 !px-2 text-xs"
                          :disabled="!oldCard.audioFile || !ankiMedia[oldCard.audioFile]"
                          @click="toggleOldAudio"
                        >
                          <UiBaseIcon :path="playingOldAudio ? mdiPause : mdiPlay" size="14" />
                          {{ t('mining.leeches.audio') }}
                        </button>
                        <span v-if="!oldCard.audioFile" class="text-xs text-ink-faint">{{ t('mining.leeches.noAudio') }}</span>
                      </div>
                    </div>
                  </div>
                </template>

                <div v-else-if="rescueBlocker === 'loadingNote'" class="flex items-start gap-3.5">
                  <div class="leech-frame w-28 shrink-0 animate-pulse" />
                  <div class="flex-1 space-y-2 pt-1">
                    <div class="h-4 w-4/5 animate-pulse rounded bg-surface-lift" />
                    <div class="h-3 w-1/2 animate-pulse rounded bg-surface-lift" />
                  </div>
                </div>

                <div v-else class="flex flex-col items-center justify-center gap-2.5 py-3 text-center">
                  <p class="text-xs text-ink-muted">
                    {{
                      rescueBlocker === 'mobile'
                        ? t('mining.leeches.mobileOfflineHint')
                        : rescueBlocker === 'offline'
                          ? t('mining.leeches.desktopOfflineHint')
                          : rescueBlocker === 'noFields'
                            ? t('mining.leeches.noMappedFieldsHint')
                            : t('mining.leeches.noteNotFoundHint')
                    }}
                  </p>
                  <div v-if="rescueBlocker === 'offline' || rescueBlocker === 'noFields'" class="flex gap-1.5">
                    <button v-if="rescueBlocker === 'offline'" type="button" class="nd-btn !h-7 !px-2.5 text-xs" @click="checkAnkiConnection(true)">
                      {{ t('mining.leeches.retryAnki') }}
                    </button>
                    <NuxtLink :to="localePath('/user/sync')" class="nd-btn !h-7 !px-2.5 text-xs">
                      {{ t('mining.leeches.openAnkiSetup') }}
                    </NuxtLink>
                  </div>
                </div>
              </div>
            </section>

            <!-- New clip (primary card with flush 16:9 media header) -->
            <section class="min-w-0" data-testid="leech-new-card">
              <div class="mb-2 flex items-center justify-between gap-2 px-1">
                <h3 class="nd-settings-section-label !mb-0 !px-0">{{ selectedClip ? t('mining.leeches.suggestion') : t('mining.leeches.afterLabel') }}</h3>
                <div v-if="selectedClip" class="flex items-center gap-1">
                  <template v-if="selectedItem.clips.length > 1">
                    <button
                      type="button"
                      class="nd-btn !h-7 !w-7 !p-0"
                      :title="`${t('mining.leeches.prevClip')} (←)`"
                      :aria-label="t('mining.leeches.prevClip')"
                      @click="cycleClip(-1)"
                    >
                      <UiBaseIcon :path="mdiChevronLeft" size="15" />
                    </button>
                    <span class="min-w-[2.25rem] text-center text-xs tabular-nums text-ink-muted">
                      {{ selectedClipIndex + 1 }}/{{ selectedItem.clips.length }}
                    </span>
                    <button
                      type="button"
                      class="nd-btn !h-7 !w-7 !p-0"
                      :title="`${t('mining.leeches.nextClip')} (→)`"
                      :aria-label="t('mining.leeches.nextClip')"
                      @click="cycleClip(1)"
                    >
                      <UiBaseIcon :path="mdiChevronRight" size="15" />
                    </button>
                  </template>
                  <button
                    type="button"
                    class="nd-btn !h-7 !px-2 text-xs"
                    :disabled="loadingMoreClipsFor.has(selectedItem.wordId)"
                    @click="loadMoreClips(selectedItem)"
                  >
                    <UiBaseIcon :path="mdiRefresh" size="13" :class="{ 'animate-spin': loadingMoreClipsFor.has(selectedItem.wordId) }" />
                    {{ t('mining.leeches.moreClips') }}
                  </button>
                </div>
              </div>

              <div v-if="selectedClip" class="overflow-hidden rounded-xl border border-hairline bg-card">
                <div class="leech-frame !rounded-none" data-testid="leech-clip-preview">
                  <img
                    :key="selectedClip.result.segment.publicId"
                    :src="selectedClip.result.segment.urls?.imageUrl"
                    alt=""
                    class="size-full object-cover"
                    :class="clipIsBlurred ? 'blur-[20px] scale-110' : ''"
                  />
                  <button
                    v-if="clipIsBlurred"
                    type="button"
                    class="absolute inset-0 m-auto flex h-8 w-fit items-center gap-1.5 rounded-md bg-black/60 px-3 text-xs font-medium text-white"
                    @click="revealClip"
                  >
                    <UiBaseIcon :path="mdiEye" size="14" />
                    {{ t('segment.contentRatingShow') }}
                  </button>
                </div>

                <div class="p-4">
                  <p v-if="!willReplace('image')" class="mb-2 text-xs text-ink-faint">{{ t('mining.leeches.imageNotSaved') }}</p>

                  <p class="text-lg leading-relaxed text-ink" lang="ja">
                    <template v-if="willReplace('sentence')">
                      <template v-for="(part, idx) in sentenceParts(selectedItem, selectedClip)" :key="idx">
                        <mark v-if="part.hit" class="leech-hit">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </template>
                    <template v-else>
                      {{ oldCard?.sentence || t('mining.leeches.noSentence') }}
                      <span class="ms-1 text-xs text-ink-faint">({{ t('mining.leeches.unchanged') }})</span>
                    </template>
                  </p>
                  <p v-if="willReplace('translation') && clipTranslation" class="mt-1 text-sm text-ink-muted">{{ clipTranslation }}</p>
                  <p v-else-if="!willReplace('translation') && oldCard?.translation" class="mt-1 text-sm text-ink-muted">
                    {{ oldCard.translation }}
                  </p>

                  <div class="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
                    <div class="flex min-w-0 items-center gap-2">
                      <button
                        v-if="willReplace('audio')"
                        type="button"
                        class="nd-btn !h-7 !px-2.5 text-xs shrink-0"
                        :title="`${t('mining.leeches.audio')} (Space)`"
                        :aria-pressed="isPlayingSegment(selectedClip.result.segment.publicId)"
                        :disabled="clipIsBlurred"
                        @click="toggleCurrentClip"
                      >
                        <UiBaseIcon :path="isPlayingSegment(selectedClip.result.segment.publicId) ? mdiPause : mdiPlay" size="14" />
                        {{ t('mining.leeches.audio') }}
                      </button>
                      <button
                        v-else
                        type="button"
                        class="nd-btn !h-7 !px-2.5 text-xs shrink-0"
                        :disabled="!oldCard?.audioFile || !ankiMedia[oldCard.audioFile]"
                        @click="toggleOldAudio"
                      >
                        <UiBaseIcon :path="playingOldAudio ? mdiPause : mdiPlay" size="14" />
                        {{ t('mining.leeches.audio') }}
                        <span class="text-ink-faint">({{ t('mining.leeches.unchanged') }})</span>
                      </button>
                      <span class="min-w-0 truncate text-xs text-ink-muted">
                        {{ mediaName(selectedClip.result.media) }} · Ep. {{ selectedClip.result.segment.episode }}
                        <template v-if="selectedClip.watchedMatch"> · {{ t('mining.leeches.watchedBadge') }}</template>
                      </span>
                    </div>

                    <label class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-ink-muted select-none">
                      <input type="checkbox" class="size-3.5 cursor-pointer accent-brand" :checked="autoplay" @change="toggleAutoplay" />
                      {{ t('mining.leeches.autoplay') }}
                    </label>
                  </div>
                </div>
              </div>

              <div v-else-if="live && (!selectedItem.fetched || loadingMoreClipsFor.has(selectedItem.wordId))"
                class="h-32 animate-pulse rounded-xl bg-surface" role="status" :aria-label="t('accountSettings.anki.loading')" />
              <div v-else class="rounded-xl bg-surface p-4" aria-live="polite">
                <p class="text-sm font-medium text-ink">
                  {{ selectedItem.busy ? t('mining.leeches.busyNotice') : t('mining.leeches.findSentence') }}
                </p>
                <p v-if="!selectedItem.busy" class="mt-1 text-sm text-ink-muted">{{ t('mining.leeches.searchHint') }}</p>
                <div class="mt-3 flex flex-wrap gap-2">
                  <button
                    v-if="selectedItem.busy"
                    type="button"
                    class="nd-btn-accent !h-8 !text-xs"
                    :disabled="loadingMoreClipsFor.has(selectedItem.wordId)"
                    @click="loadMoreClips(selectedItem)"
                  >
                    <UiBaseIcon :path="mdiRefresh" size="15" :class="{ 'animate-spin': loadingMoreClipsFor.has(selectedItem.wordId) }" />
                    {{ t('searchErrors.retry') }}
                  </button>
                  <NuxtLink
                    :to="examplePath(selectedItem)"
                    target="_blank"
                    rel="noopener"
                    class="!h-8 !text-xs"
                    :class="selectedItem.busy ? 'nd-btn' : 'nd-btn-accent'"
                  >
                    {{ t('mining.leeches.searchExamples') }}
                    <UiBaseIcon :path="mdiOpenInNew" size="15" />
                  </NuxtLink>
                </div>
              </div>
            </section>

            <!-- Anki fields & tag options (native settings card) -->
            <details
              v-if="!rescueBlocker && !activeUndoRecord"
              class="leech-fields-details rounded-xl border border-line-subtle bg-card"
              :open="activeNoteHasLeechTag || activeNoteSuspendedCount > 0"
            >
              <summary class="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-medium text-ink-muted hover:text-ink transition-colors">
                <span>{{ t('mining.leeches.fieldsLabel') }} · {{ selectedFieldKeys.length }}</span>
                <UiBaseIcon :path="mdiChevronRight" size="16" class="leech-details-chevron text-ink-faint transition-transform" />
              </summary>
              <div
                v-if="rescueBlocker === null && selectedClip && !activeUndoRecord"
                class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-subtle px-4 py-3 text-xs text-ink-muted"
              >
                <label
                  v-for="field in compatibleMappedFields"
                  :key="field.key"
                  class="inline-flex items-center gap-1.5 cursor-pointer select-none"
                  :title="proposedFieldPreview(field.value, selectedClip.result)"
                >
                  <input
                    type="checkbox"
                    class="size-3.5 rounded border-hairline accent-brand cursor-pointer"
                    :checked="selectedFieldKeys.includes(field.key)"
                    :data-testid="`leech-field-${field.key}`"
                    @change="toggleFieldKey(field.key)"
                  />
                  {{ field.key }}
                </label>
                <span v-if="activeNoteHasLeechTag || activeNoteSuspendedCount > 0" class="h-4 w-px bg-line-subtle" aria-hidden="true" />
                <label v-if="activeNoteHasLeechTag" class="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input v-model="removeLeechTag" type="checkbox" class="size-3.5 rounded border-hairline accent-brand cursor-pointer" />
                  {{ t('mining.leeches.removeLeechTag') }}
                </label>
                <label v-if="activeNoteSuspendedCount > 0" class="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input v-model="unsuspendCards" type="checkbox" class="size-3.5 rounded border-hairline accent-brand cursor-pointer" />
                  {{ t('mining.leeches.unsuspendCard') }}
                </label>
              </div>
            </details>
          </div>
        </div>

        <!-- Single unified sticky footer: profile actions left, rescue actions right -->
        <footer class="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle bg-card/40 px-5 py-3">
          <div v-if="rescueQuota && !unlimited && !rescueBlocker && !activeUndoRecord && !updatingAnki"
            role="status" class="w-full text-xs text-ink-muted" data-testid="rescue-quota">
            {{ exhausted ? t('cardHealth.rescueLimit', { date: resetDate })
              : t('cardHealth.rescuesLeft', { left: rescueQuota.remaining, limit: rescueQuota.limit }) }}
          </div>
          <div v-if="!live || (selectedItem.dictionaryId && ankiConnected)" class="flex items-center gap-1.5">
            <button
              type="button"
              class="nd-btn !h-8 !px-2.5 text-xs"
              :disabled="locked || selectedItem.state === 'known'"
              :title="`${t('mining.leeches.markKnown')} (M)`"
              @click="handleMarkWord(selectedItem.wordId, 'known')"
            >
              <UiBaseIcon :path="mdiCheck" size="14" />
              {{ t('mining.leeches.markKnown') }}
            </button>
            <button
              type="button"
              class="nd-btn !h-8 !px-2.5 text-xs"
              :disabled="locked"
              :title="`${t('mining.leeches.dismissWord')} (X)`"
              @click="handleMarkWord(selectedItem.wordId, 'ignored')"
            >
              <UiBaseIcon :path="mdiEyeOffOutline" size="14" />
              {{ t('mining.leeches.dismissWord') }}
            </button>
          </div>

          <div v-if="activeUndoRecord" class="flex flex-wrap items-center gap-2" data-testid="leech-undo-banner">
            <span class="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
              <UiBaseIcon :path="mdiCheck" size="14" />
              {{ t('mining.leeches.undoReady') }}
            </span>
            <button
              type="button"
              class="nd-btn !h-8 !px-2.5 text-xs"
              :disabled="!ankiConnected || locked"
              data-testid="leech-undo-btn"
              @click="revertAnkiUpdate(activeUndoRecord)"
            >
              <UiBaseIcon :path="mdiUndoVariant" size="14" />
              {{ t('mining.leeches.revertInAnki') }}
            </button>
            <button type="button" class="nd-btn-accent !h-8 text-xs" data-testid="leech-next-btn" :disabled="locked" @click="nextWord">
              {{ t('mining.leeches.next') }}
            </button>
          </div>

          <div v-else class="flex items-center gap-2">
            <button type="button" class="nd-btn !h-8 !px-3 text-xs" :disabled="locked" :title="`${t('mining.leeches.skip')} (↓)`" @click="skipWord">
              {{ t('mining.leeches.skip') }}
            </button>
            <NuxtLink v-if="exhausted && !rescueBlocker" :to="localePath('/plus') + '#support'"
              class="nd-btn-accent !h-8 text-xs" data-testid="rescue-plus">
              {{ t('cardHealth.unlockRescues') }}
            </NuxtLink>
            <button
              v-else-if="selectedClip"
              type="button"
              class="nd-btn-accent !h-8 text-xs"
              :disabled="locked || !canRescue"
              :title="`${t('mining.leeches.rescue')} (Enter)`"
              data-testid="leech-update-anki-btn"
              @click="applyAnkiUpdate"
            >
              <UiBaseIcon v-if="updatingAnki" :path="mdiSync" size="15" class="animate-spin" />
              {{ updatingAnki ? t('mining.leeches.updatingAnki') : t('mining.leeches.rescue') }}
            </button>
          </div>
        </footer>
      </article>
    </CommonBaseModal>
  </div>
</template>

<style scoped>
@container (max-width: 54rem) {
  .health-tabs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@container (max-width: 38rem) {
  .health-tabs {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .health-tabs > button {
    white-space: normal;
    min-width: 0;
    overflow-wrap: anywhere;
  }
}
.leech-panel {
  background: var(--card-background);
  border-radius: 0.875rem;
  border: 1px solid color-mix(in srgb, var(--ink) 9%, transparent);
}

.leech-frame {
  position: relative;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 0.5rem;
  background: var(--surface-lift);
}

.leech-hit {
  background: transparent;
  color: var(--ink);
  font-weight: 600;
  text-decoration: underline;
  text-decoration-color: var(--accent);
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}

.leech-fields-details summary::-webkit-details-marker {
  display: none;
}

.leech-fields-details[open] .leech-details-chevron {
  transform: rotate(90deg);
}
</style>
