<script setup lang="ts">
import { mdiChevronLeft, mdiChevronRight, mdiClose, mdiImageOffOutline, mdiMagnify, mdiPause, mdiVolumeHigh, mdiMessageTextOutline, mdiUndoVariant } from '@mdi/js';
import { readLeechMetadata, type LeechMetadata } from '~/utils/leechMetadata';
import { ankiStore } from '~/stores/anki';
import type { Check, HealthRow, createHealthCache } from '~/utils/cardHealth';
import AnkiCardPreview from './AnkiCardPreview.vue';
import { renderedDesign, readCardDesign, escapeCardText } from '~/utils/ankiCardPreview';

const props = defineProps<{
  preferenceKey?: string;
  cache: ReturnType<typeof createHealthCache>;
  rows: HealthRow[]; selectedIssue?: Check | null; model: string;
  view?: string; undoDisabled?: boolean; indexing?: boolean;
}>();
const emit = defineEmits<{
  page: [ids: number[]]; open: [id: number]; review: [wordId: number, sequence: number[]];
  undo: [id: number]; visible: [ids: number[], recent: boolean, historyIds: number[]]; stop: [];
}>();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const anki = ankiStore();
const search = ref('');
const page = ref(0);
const size = 20;
const selected = ref<HealthRow | null>(null);
const deck = ref('');
const order = ref('most');
watch(() => props.preferenceKey, key => {
  if (!key || !import.meta.client) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    order.value = ['least', 'recent'].includes(saved?.order) ? saved.order : 'most';
    deck.value = typeof saved?.deck === 'string' ? saved.deck : '';
  } catch { /* Invalid preferences use defaults. */ }
}, { immediate: true });
watch([deck, order], () => {
  if (!props.preferenceKey) return;
  try {
    sessionStorage.setItem(props.preferenceKey, JSON.stringify({ deck: deck.value, order: order.value }));
  } catch { /* Storage is optional. */ }
});
const queue = computed(() => props.view === 'leeches' || props.view === 'risk');
const decks = computed(() => [...new Set(props.rows.flatMap(row => row.review?.decks ?? []))].sort());
const relativeTime = computed(() => new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto' }));
function date(timestamp?: number | null) {
  if (!timestamp) return '';
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return relativeTime.value
    .format((day(new Date(timestamp)) - day(new Date())) / 86400000, 'day');
}
// Sort only when the source or order changes, not for each keystroke.
const ordered = computed(() => {
  return props.rows.slice().sort((a, b) => {
    const x = a.review;
    const y = b.review;
    if (props.view === 'rescued') return (y?.updatedAt ?? 0) - (x?.updatedAt ?? 0);
    if (!queue.value && !!x !== !!y) return x ? -1 : 1;
    if (!x || !y) return 0;
    if (order.value === 'recent') return (y.lastLapse ?? 0) - (x.lastLapse ?? 0);
    return ((x.lapses ?? 0) - (y.lapses ?? 0)) * (order.value === 'least' ? 1 : -1);
  });
});
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  if (!query && !deck.value) return ordered.value;
  return ordered.value.filter(row => {
    if (deck.value && !row.review?.decks?.includes(deck.value)) return false;
    return !query || [row.word, row.reading, row.sentence, row.review?.gloss ?? '', String(row.id)].some(s => s.toLowerCase().includes(query));
  });
});
const visible = computed(() => filtered.value.slice(page.value * size, (page.value + 1) * size));
// Queue notes have review data from the live scan. Read the rest a page at a
// time, keeping review logs out of the full collection scan.
const history = shallowRef<Record<number, LeechMetadata>>({});
const missingIds = computed(() => visible.value.filter(row =>
  row.id > 0 && row.review?.lapses == null && (!row.summaryOnly || row.review?.updatedAt)).map(row => row.id));
const rescues = computed(() => new Map(visible.value.flatMap(row =>
  row.review?.updatedAt ? [[row.id, row.review.updatedAt] as const] : [])));
watch([() => missingIds.value.join(','), () => props.cache], async (_, __, cleanup) => {
  const cache = props.cache.history;
  const cached: Record<number, LeechMetadata> = {};
  const ids: number[] = [];
  for (const id of missingIds.value) {
    const entry = cache.get(id);
    if (entry && entry.followUp?.since === rescues.value.get(id)) cached[id] = entry;
    else ids.push(id);
  }
  history.value = cached;
  if (!ids.length) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
  try {
    const known = new Map(visible.value.map(row => [row.id, row.cards]));
    const cardIds = ids.every(id => known.get(id)?.length) ? ids.flatMap(id => known.get(id)!) : undefined;
    const data = await readLeechMetadata(ids, (action, params, options) =>
      anki.executeAction(action, params, { ...options, signal }), undefined, { cardIds, rescues: rescues.value });
    if (signal.aborted) return;
    for (const id of ids) {
      const entry = data[id];
      if (entry) cache.set(id, entry);
    }
    while (cache.size > 200) cache.delete(cache.keys().next().value!);
    history.value = { ...cached, ...data };
  } catch { /* Offline or unsupported review history stays unknown. */ }
}, { immediate: true });
const tableRows = computed(() => visible.value.map(row => ({
  row, followUp: row.review?.followUp ?? history.value[row.id]?.followUp, waiting: props.indexing && row.summaryOnly,
  lapses: row.review?.lapses ?? history.value[row.id]?.lapses,
  lastLapse: row.review?.lastLapse ?? history.value[row.id]?.lastLapse,
})));
watch([search, () => props.selectedIssue, deck, order], () => { page.value = 0; });
watch([search, () => props.selectedIssue, deck, order, page], () => emit('stop'));
watch([decks, () => props.indexing], ([names, scanning]) => {
  if (!scanning && !names.includes(deck.value)) deck.value = '';
}, { immediate: true });
watch(() => filtered.value.length, n => { page.value = Math.min(page.value, Math.max(0, Math.ceil(n / size) - 1)); });
function reviewIds(rows: HealthRow[]) {
  return rows.flatMap(row => row.review?.wordId != null && row.review.status !== 'rescued' ? [row.review.wordId] : []);
}
function activate(row: HealthRow) {
  stop();
  emit('stop');
  if (row.review?.wordId != null && row.review.status !== 'rescued') {
    emit('review', row.review.wordId, reviewIds(filtered.value));
  } else selected.value = row;
}
watch([visible, order], ([rows, sort]) => {
  const historyIds = rows.filter(row => row.review?.status === 'rescued').map(row => row.id);
  emit('page', rows.map(row => row.id));
  emit('visible', reviewIds(rows), sort === 'recent', historyIds);
}, { immediate: true });

const images = shallowRef(new Map<string, string>());
const pendingImages = shallowRef(new Set<string>());
const playing = ref('');
const failed = ref('');
let player: HTMLAudioElement | undefined;
let playback = 0;
function stop() {
  playback++;
  player?.pause();
  player = undefined;
  playing.value = '';
}
async function play(file: string) {
  emit('stop');
  const wasPlaying = playing.value === file;
  stop();
  failed.value = '';
  if (wasPlaying) return;
  const token = playback;
  playing.value = file;
  try {
    const url = await anki.retrieveMediaDataUrl(file, AbortSignal.timeout(8000));
    if (token !== playback) return;
    if (!url) throw new Error('Missing audio');
    player = new Audio(url);
    player.onended = () => { if (token === playback) stop(); };
    await player.play();
  } catch {
    if (token === playback) { failed.value = file; stop(); }
  }
}
// Enriching a gloss must not interrupt playback or reload thumbnails.
const pageFiles = computed(() => JSON.stringify(visible.value.map(row => [row.id, row.image])));
watch([pageFiles, () => props.cache], async (_, __, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  stop();
  failed.value = '';
  const cache = props.cache;
  const files = new Set(visible.value.map(row => row.image));
  const loaded = new Map<string, string>();
  const pending: string[] = [];
  for (const file of files) {
    if (!file) continue;
    const url = cache.image(file);
    if (url) loaded.set(file, url);
    else pending.push(file);
  }
  images.value = loaded;
  pendingImages.value = new Set(pending);
  async function loadNext() {
    while (!controller.signal.aborted) {
      const file = pending.shift();
      if (!file) return;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const url = await anki.retrieveMediaDataUrl(file, signal).catch(() => null);
      if (controller.signal.aborted) return;
      const remaining = new Set(pendingImages.value);
      remaining.delete(file);
      pendingImages.value = remaining;
      if (url && !signal.aborted) {
        cache.remember(file, url);
        loaded.set(file, url);
        images.value = new Map(loaded);
      }
    }
  }
  // Limit concurrent reads so audio and opening a note stay responsive.
  await Promise.all([loadNext(), loadNext(), loadNext()]);
}, { immediate: true });

onBeforeUnmount(stop);
const sounds = ['wordAudio', 'sentenceAudio'] as const;
const soundLabel = (key: typeof sounds[number]) => key === 'wordAudio'
  ? t('searchpage.main.buttons.wordaudio') : t('accountSettings.anki.sentenceAudio');

const design = shallowRef<ReturnType<typeof readCardDesign>>(null);
const values = shallowRef<Map<string, string> | null>(null);
const previewModel = ref('');
const previewAudio = shallowRef<Partial<Record<typeof sounds[number], string>>>({});
const loading = ref(false);
const back = ref(true);
const ordinal = ref(0);
watch(selected, async (row, _, cleanup) => {
  stop();
  values.value = null;
  design.value = null;
  previewModel.value = '';
  previewAudio.value = row ?? {};
  if (!row) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
  loading.value = true;
  ordinal.value = 0;
  back.value = true;
  try {
    // The review queue also contains notes from models other than the export profile.
    const snapshot = await anki.getNoteSnapshot(row.id, signal, true);
    if (signal.aborted || snapshot?.noteId !== row.id) return;
    previewModel.value = snapshot.modelName;
    const audio = { wordAudio: row.wordAudio, sentenceAudio: row.sentenceAudio };
    for (const [field, value] of Object.entries(snapshot.fields)) {
      const file = value.match(/\[sound:([^\]/\\:]+)\]/i)?.[1];
      if (!file) continue;
      if (/sentence|example|例文/i.test(field)) audio.sentenceAudio ??= file;
      else if (/word|vocab|expression|単語/i.test(field)) audio.wordAudio ??= file;
    }
    previewAudio.value = audio;
    const actions = ['modelTemplates', 'modelStyling'].map(action => ({
      action, version: 6, params: { modelName: snapshot.modelName },
    }));
    const response = await anki.executeAction('multi', { actions }, { silent: true, signal }).catch(() => null);
    if (controller.signal.aborted) return;
    const model = readCardDesign(response);
    if (snapshot.renderedCards?.length) {
      design.value = renderedDesign(snapshot.renderedCards, model);
      values.value = new Map();
      return;
    }
    design.value = model;
    const data = new Map(Object.entries(snapshot.fields));
    data.set('Type', escapeCardText(snapshot.modelName));
    data.set('Tags', escapeCardText(snapshot.tags.join(' ')));
    values.value = data;
  } catch {
    // The scanned summary remains available when Anki has closed.
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
});
const preview = computed(() => design.value?.cards[ordinal.value]);
</script>

<template>
  <section class="space-y-3">
    <div class="flex flex-wrap items-center gap-2">
      <div class="relative min-w-0 flex-1 basis-48">
        <UiBaseIcon :path="mdiMagnify" size="16" class="absolute start-3 top-2.5 text-ink-muted" />
        <input v-model="search" type="search" class="nd-input !h-9 !rounded-full !ps-9 w-full" :placeholder="t('cardHealth.search')" :aria-label="t('cardHealth.search')" />
      </div>
      <template v-if="queue">
        <select v-if="decks.length" v-model="deck" class="nd-select !h-9 max-w-full truncate sm:max-w-44" :aria-label="t('mining.leeches.deck')">
          <option value="">{{ t('mining.leeches.allDecks') }}</option>
          <option v-for="name in decks" :key="name" :value="name">{{ name }}</option>
        </select>
        <select v-model="order" class="nd-select !h-9 max-w-full" :aria-label="t('mining.leeches.order')">
          <option value="most">{{ t('mining.leeches.most') }}</option>
          <option value="least">{{ t('mining.leeches.least') }}</option>
          <option value="recent">{{ t('mining.leeches.recent') }}</option>
        </select>
      </template>
    </div>
    <p v-if="failed" role="status" class="text-sm text-ink-muted">{{ t('accountSettings.anki.noRecording') }}</p>
    <div class="nd-settings-group nd-settings-table-wrap">
      <table class="nd-settings-table health-table" data-testid="leeches-list" :aria-label="t('mining.leeches.listTitle', { n: filtered.length })">
        <thead><tr>
          <th>{{ t('vocabulary.wordsTable.colWord') }}</th>
          <th>{{ t('mining.leeches.beforeLabel') }}</th>
          <th>{{ t('mining.leeches.audio') }}</th>
          <th>{{ t('mining.leeches.minLapsesLabel') }}</th>
          <th>{{ t('mining.leeches.last') }}</th>
          <th>{{ t('cardHealth.checks') }}</th>
          <th />
        </tr></thead>
        <tbody>
          <tr v-for="{ row, waiting, lapses, lastLapse, followUp } in tableRows" :aria-busy="waiting || undefined" :key="row.id" class="is-clickable" :data-note="row.id"
            :data-testid="row.review?.wordId != null ? 'leech-row-' + row.review.wordId : undefined"
            :class="{ 'is-active': selected?.id === row.id }" @click="activate(row)">
            <td>
              <strong class="block text-base font-medium break-words" lang="ja">{{ row.word || '#' + row.id }}</strong>
              <span v-if="row.reading && row.reading !== row.word" class="block text-xs text-ink-muted" lang="ja">{{ row.reading }}</span>
              <span v-if="row.review?.updatedAt" class="block text-xs text-ink-muted" :title="new Date(row.review.updatedAt).toLocaleString(locale)">
                {{ t('mining.leeches.rescued') }} · {{ date(row.review.updatedAt) }}
              </span>
              <span v-if="row.review?.updatedAt" class="block text-xs tabular-nums" data-testid="rescue-outcome"
                :class="followUp?.latestFailed ? 'text-amber-500' : 'text-ink-muted'">
                <template v-if="followUp?.since === row.review.updatedAt">
                  {{ followUp.total ? t('cardHealth.passed', { passed: followUp.passed, total: followUp.total }) : t('cardHealth.waiting') }}
                  <template v-if="followUp.latestFailed"> · {{ t('cardHealth.again') }}</template>
                </template>
                <template v-else>{{ t('cardHealth.unavailable') }}</template>
              </span>
              <span v-if="row.review?.decks?.length || row.review?.gloss" class="block truncate text-xs text-ink-muted"
                :title="row.review.decks?.join(', ')">{{ [row.review.gloss, row.review.decks?.join(', ')].filter(Boolean).join(' · ') }}</span>
            </td>
            <td>
              <div v-if="waiting" class="flex items-center gap-3" aria-hidden="true">
                <span class="health-placeholder h-12 w-20 shrink-0 rounded-md" />
                <span class="health-placeholder h-3 w-2/3 rounded" />
              </div>
              <span v-else-if="row.summaryOnly" class="text-ink-muted">—</span>
              <div v-else class="flex items-center gap-3">
                <button type="button" class="group relative grid h-12 w-20 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-md bg-surface-lift text-ink-faint"
                  :title="t('accountSettings.anki.preview')" :aria-label="t('accountSettings.anki.preview') + ' ' + row.word"
                  @click.stop="selected = row; $emit('stop')">
                  <img v-if="row.image && images.has(row.image)" :src="images.get(row.image)" class="size-full object-cover" alt="" />
                  <span v-else-if="row.image && pendingImages.has(row.image)" class="health-placeholder size-full" aria-hidden="true" />
                  <UiBaseIcon v-else :path="mdiImageOffOutline" size="18" />
                  <span class="absolute inset-0 hidden place-items-center bg-black/50 text-white group-hover:grid group-focus-visible:grid">
                    <UiBaseIcon :path="mdiMagnify" size="17" />
                  </span>
                </button>
                <span lang="ja" class="line-clamp-2 break-words">{{ row.sentence || '—' }}</span>
              </div>
            </td>
            <td>
              <div v-if="waiting" class="flex gap-1.5" aria-hidden="true">
                <span v-for="key in sounds" :key="key" class="health-placeholder size-8 rounded-lg" />
              </div>
              <div v-else class="flex gap-1.5">
                <button v-for="key in sounds" :key="key" type="button" class="nd-btn !size-8 !px-0 disabled:opacity-30"
                  :disabled="!row[key]" :title="soundLabel(key)" :aria-label="soundLabel(key) + ' ' + row.word"
                  :aria-pressed="!!row[key] && playing === row[key]" @click.stop="row[key] && play(row[key])">
                  <UiBaseIcon :path="row[key] && playing === row[key] ? mdiPause : key === 'wordAudio' ? mdiVolumeHigh : mdiMessageTextOutline" size="15" />
                </button>
              </div>
            </td>
            <td class="tabular-nums">
              <span class="metric-label">{{ t('mining.leeches.minLapsesLabel') }} · </span>{{ lapses ?? '—' }}
            </td>
            <td class="text-ink-muted" :title="lastLapse ? new Date(lastLapse).toLocaleString(locale) : undefined">
              <span class="metric-label">{{ t('mining.leeches.last') }} · </span>
              <span v-if="indexing && lapses && !lastLapse" class="health-placeholder inline-block h-3 w-14 rounded" aria-hidden="true" />
              <template v-else>{{ date(lastLapse) || '—' }}</template>
            </td>
            <td :class="{ 'no-issues': !row.issues.length }">
              <span v-if="waiting" class="health-placeholder block h-3 w-2/3 rounded" aria-hidden="true" />
              <ul v-else-if="row.issues.length" class="space-y-0.5 text-[0.8125rem] leading-snug">
                <li v-for="issue in row.issues" :key="issue.key"
                  :class="selectedIssue && selectedIssue !== issue.key ? 'text-ink-muted' : 'text-ink'">
                  {{ t('cardHealth.' + issue.key) }}
                  <span v-if="issue.key === 'difficult'" lang="ja" class="block break-words text-xs text-ink-muted">{{ issue.detail }}</span>
                </li>
              </ul>
              <span v-else class="text-ink-muted">—</span>
            </td>
            <td class="text-end">
              <button v-if="row.review?.status === 'rescued' && row.review.canUndo !== false" data-testid="undo-rescue" type="button"
                class="nd-btn max-w-full !h-8 !px-2 !text-xs" :disabled="undoDisabled" :title="t('mining.leeches.revertInAnki')"
                :aria-label="t('mining.leeches.revertInAnki') + ' ' + row.word" @click.stop="$emit('undo', row.id)">
                <UiBaseIcon :path="mdiUndoVariant" size="16" /><span class="preview-label truncate">{{ t('mining.leeches.revertInAnki') }}</span>
              </button>
              <button v-else-if="row.review?.wordId != null" type="button" class="nd-btn !h-8 !px-2 !text-xs" :aria-label="t('mining.leeches.review') + ' ' + row.word">
                <span class="preview-label">{{ t('mining.leeches.review') }}</span><UiBaseIcon :path="mdiChevronRight" size="15" />
              </button>
              <button v-else type="button" class="nd-btn !h-8 !px-2 !text-xs" :aria-label="t('accountSettings.anki.preview') + ' ' + row.word">
                <span class="preview-label">{{ t('accountSettings.anki.preview') }}</span><UiBaseIcon :path="mdiChevronRight" size="15" />
              </button>
            </td>
          </tr>
          <tr v-if="!visible.length"><td colspan="7" class="text-center text-ink-muted">{{ t('mining.leeches.none') }}</td></tr>
        </tbody>
      </table>
    </div>
    <div v-if="filtered.length > size" class="flex items-center justify-end gap-2">
      <button type="button" class="nd-btn !size-8 !px-0" :aria-label="t('mining.leeches.prevWord')" :disabled="!page" @click="page--"><UiBaseIcon :path="mdiChevronLeft" size="15" /></button>
      <span class="text-sm tabular-nums">{{ page + 1 }} / {{ Math.ceil(filtered.length / size) }}</span>
      <button type="button" class="nd-btn !size-8 !px-0" :aria-label="t('mining.leeches.next')" :disabled="(page + 1) * size >= filtered.length" @click="page++"><UiBaseIcon :path="mdiChevronRight" size="15" /></button>
    </div>
    <CommonBaseModal :open="!!selected" transition="nd-drawer" :label="t('accountSettings.anki.preview')"
      overlay-class="items-stretch justify-end bg-fixed-scrim/60"
      panel-class="h-full w-full max-w-[36rem] overflow-y-auto border-s border-line-subtle bg-background p-5"
      @close="selected = null">
      <article v-if="selected" class="space-y-5" data-testid="health-preview">
        <header class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <h2 lang="ja" class="break-words text-xl font-semibold">{{ selected.word || '#' + selected.id }}</h2>
            <span class="text-sm text-ink-muted">{{ selected.reading }}<span v-if="previewModel"> · {{ previewModel }}</span></span>
          </div>
          <button type="button" class="nd-btn !size-8 !px-0" :aria-label="t('adminLayout.close')" @click="selected = null"><UiBaseIcon :path="mdiClose" size="16" /></button>
        </header>
        <p v-if="loading" role="status">{{ t('accountSettings.anki.loadingTemplate') }}</p>
        <div v-else-if="preview && design && values" class="space-y-3">
          <select v-if="design.cards.length > 1" v-model.number="ordinal" class="nd-select w-full" :aria-label="t('accountSettings.anki.preview')">
            <option v-for="(card, index) in design.cards" :key="index" :value="index">{{ card.name }}</option>
          </select>
          <AnkiCardPreview v-model:back="back" :card="preview" :css="design.css" :values="values"
            :ordinal="(preview.rendered?.ord ?? ordinal) + 1" :images="images" />
        </div>
        <div v-else class="space-y-3 rounded-xl bg-surface p-4">
          <img v-if="selected.image && images.has(selected.image)" :src="images.get(selected.image)" alt="" class="max-h-60 rounded-lg object-contain" />
          <p lang="ja">{{ selected.sentence }}</p>
          <p class="text-xs text-ink-muted">{{ t('accountSettings.anki.previewHint') }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button v-for="key in sounds" :key="key" class="nd-btn !text-xs" type="button" :disabled="!previewAudio[key]"
            :aria-pressed="!!previewAudio[key] && playing === previewAudio[key]" @click="previewAudio[key] && play(previewAudio[key])">
            <UiBaseIcon :path="previewAudio[key] && playing === previewAudio[key] ? mdiPause : mdiVolumeHigh" size="15" />{{ soundLabel(key) }}
          </button>
          <span v-if="failed" role="status">{{ t('accountSettings.anki.noRecording') }}</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <NuxtLink v-if="selected.word" :to="localePath('/search/' + encodeURIComponent(selected.word))" target="_blank" rel="noopener" class="nd-btn">
            {{ t('mining.leeches.searchExamples') }}
          </NuxtLink>
          <button class="nd-btn-accent" type="button" @click="$emit('open', selected.id)">{{ t('mining.leeches.openInAnki') }}</button>
        </div>
      </article>
    </CommonBaseModal>
  </section>
</template>

<style scoped>
.health-placeholder { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.health-table { table-layout: fixed; }
.health-table th:first-child { width: 15%; }
.health-table th:nth-child(3) { width: 6.5rem; }
.health-table th:nth-child(4) { width: 5rem; }
.health-table th:nth-child(5) { width: 8rem; }
.health-table th:nth-child(6) { width: 16%; }
.metric-label { display: none; }
.health-table th:last-child { width: 8rem; }
.health-table :is(th, td) { overflow-wrap: anywhere; }
@container (max-width: 66rem) {
  .preview-label { display: none; }
  .health-table th:last-child { width: 2.25rem; }
}
@container (max-width: 54rem) {
  .health-table, .health-table tbody { display: block; }
  .health-table thead { display: none; }
  .health-table tbody tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: 0.625rem;
    padding-block: 0.875rem;
  }
  .health-table tbody tr + tr { border-top: 1px solid var(--line-subtle); }
  .health-table tr > td { padding: 0 !important; border: 0 !important; min-width: 0; }
  .health-table td:nth-child(2) { grid-area: 2 / 1 / 3 / -1; }
  .health-table td:first-child { grid-area: 1 / 1 / 2 / 3; }
  .health-table td:nth-child(3) { grid-area: 1 / 3; }
  .health-table td:nth-child(7) { grid-area: 1 / 4; }
  .health-table td:nth-child(4) { grid-area: 3 / 1 / 4 / 2; }
  .health-table td:nth-child(5) { grid-area: 3 / 2 / 4 / -1; }
  .health-table td:nth-child(6) { grid-area: 4 / 1 / 5 / -1; }
  .health-table td.no-issues { display: none; }
  .health-table td:is(:nth-child(4), :nth-child(5)) { font-size: 0.75rem; }
  .metric-label { display: inline; color: var(--ink-muted); }
  .health-table td[colspan] { grid-column: 1 / -1; }
}
</style>
