<script setup lang="ts">
import {
  mdiBookOpenPageVariantOutline,
  mdiDraw,
  mdiMagnify,
  mdiMovieOpenOutline,
  mdiPencilOutline,
  mdiSchool,
  mdiShape,
  mdiTrendingUp,
} from '@mdi/js';
import type { Media } from '@brigadasos/nadeshiko-sdk';
import type { GridResponse } from '@brigadasos/nadeshiko-shared/kanjiGrid';
import type { SourceName } from '@brigadasos/nadeshiko-shared/studyApi';
import { groupsFor, kanjiFiles, loadKanjiGroups, type KanjiGroup } from '~/utils/kanjiGrid';

export type KanjiGroupKind =
  | 'kanken'
  | 'jlpt'
  | 'school'
  | 'more'
  | 'wk'
  | 'rtk'
  | 'klc'
  | 'jpdb'
  | 'frequency'
  | 'strokes'
  | 'media'
  | 'custom';

/** Kanji sources in the exact same step-by-step pattern as Word lists: category cards, then selectable rows. */
const props = defineProps<{
  group: KanjiGroupKind | null;
  has: (source: SourceName) => boolean;
  isHere: (source: SourceName) => boolean;
  chosenByCharacters: ReadonlySet<string>;
}>();
const customText = defineModel<string>('customText', { required: true });
const emit = defineEmits<{ open: [group: KanjiGroupKind]; toggle: [source: SourceName] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const { mediaName } = useMediaName();
const sdk = useNadeshikoSdk();

const index = shallowRef<GridResponse['index']>([]);
const loadedFiles = shallowRef<Partial<Record<keyof typeof kanjiFiles, KanjiGroup[]>>>({});
const query = ref('');
const titles = shallowRef<Media[]>([]);
const mediaCache = shallowRef<Record<string, string>>({});
const busyMedia = ref('');
const loading = ref(false);
const error = ref(false);

const MORE_KINDS = ['wk', 'rtk', 'klc', 'jpdb', 'frequency', 'strokes'] as const;
const RANKED_KINDS = new Set<string>(['kanken', 'jlpt', 'grade', 'joyo', 'wk', 'rtk', 'klc', 'jpdb', 'frequency']);

const groupLabels = computed<Record<string, string>>(() => ({
  kanken: t('kanjiIndex.byKanken'),
  jlpt: 'JLPT',
  school: t('study.kanji.groups.school'),
  grade: t('kanjiIndex.byGrade'),
  joyo: 'Jōyō',
  wk: 'WaniKani',
  rtk: 'RTK',
  klc: 'KLC',
  jpdb: 'JPDB',
  frequency: t('myKanji.frequency'),
  strokes: t('kanjiIndex.byStrokes'),
  media: t('myKanji.media'),
  custom: t('study.kanji.custom'),
}));

interface PickRow {
  id: string;
  name: string;
  about: string;
  source: SourceName;
  isOut: boolean;
}

function makeRows(kind: 'kanken' | 'jlpt' | 'grade' | 'joyo' | 'wk' | 'rtk' | 'klc' | 'jpdb' | 'frequency' | 'strokes'): PickRow[] {
  const list =
    kind in kanjiFiles
      ? (loadedFiles.value[kind as keyof typeof kanjiFiles] ?? [])
      : groupsFor(
          kind,
          index.value,
          [],
          '',
          '',
          (n) => (n === 8 ? t('kanjiIndex.secondary') : t('tokenTooltip.kanjiGrade', { grade: n })),
          t('kanjiIndex.noJlpt'),
        );
  const prefix = groupLabels.value[kind] ?? '';
  const ranked = RANKED_KINDS.has(kind);
  let previous = '';
  return list.map((item, i) => {
    const glyphs = [...new Set(item.glyphs)].filter((c) => /^\p{Unified_Ideograph}$/u.test(c));
    const characters = glyphs.join('');
    const title = item.label.startsWith(prefix) || !prefix ? item.label : `${prefix} ${item.label}`;
    const name = Array.from(title).slice(0, 70).join('');
    const source: SourceName = {
      kanji: {
        name,
        characters,
        skill: 'writing',
        unit: 'word',
        ...(ranked && { previous }),
      },
    };
    if (ranked) previous += characters;
    const isHere = props.isHere(source);
    const sample = glyphs.slice(0, 10).join(' ');
    const countText = t('study.kanji.count', { count: formatNumber(glyphs.length) });
    return {
      id: `${kind}-${i}`,
      name: item.label,
      about: isHere ? t('study.new.here') : [countText, glyphs.length > 10 ? `${sample} …` : sample].filter(Boolean).join(' · '),
      source,
      isOut: isHere || !glyphs.length,
    };
  });
}

const rowsByKind = computed<Record<string, PickRow[]>>(() => ({
  kanken: makeRows('kanken'),
  jlpt: makeRows('jlpt'),
  school: [...makeRows('joyo'), ...makeRows('grade')],
  wk: makeRows('wk'),
  rtk: makeRows('rtk'),
  klc: makeRows('klc'),
  jpdb: makeRows('jpdb'),
  frequency: makeRows('frequency'),
  strokes: makeRows('strokes'),
}));

const chosenCount = (kind: string) =>
  (rowsByKind.value[kind] ?? []).filter((row) => props.has(row.source)).length;
const moreChosenCount = computed(() => MORE_KINDS.reduce((sum, kind) => sum + chosenCount(kind), 0));

const categories = computed(() => [
  { id: 'kanken' as const, name: t('kanjiIndex.byKanken'), about: t('study.kanji.groups.kankenAbout'), icon: mdiDraw, tone: 'red' as const, chosen: chosenCount('kanken') },
  { id: 'jlpt' as const, name: 'JLPT', about: t('study.kanji.groups.jlptAbout'), icon: mdiSchool, tone: 'green' as const, chosen: chosenCount('jlpt') },
  { id: 'school' as const, name: t('study.kanji.groups.school'), about: t('study.kanji.groups.schoolAbout'), icon: mdiBookOpenPageVariantOutline, tone: 'blue' as const, chosen: chosenCount('school') },
  { id: 'more' as const, name: t('study.kanji.groups.more'), about: t('study.kanji.groups.moreAbout'), icon: mdiShape, tone: 'yellow' as const, chosen: moreChosenCount.value },
  { id: 'media' as const, name: t('myKanji.media'), about: t('study.kanji.groups.mediaAbout'), icon: mdiMovieOpenOutline, tone: 'plain' as const, chosen: 0 },
  { id: 'custom' as const, name: t('study.kanji.custom'), about: t('study.kanji.groups.customAbout'), icon: mdiPencilOutline, tone: 'plain' as const, chosen: 0 },
]);

const moreCategories = computed(() => [
  { id: 'wk' as const, name: 'WaniKani', about: '1 – 60', icon: mdiSchool, tone: 'red' as const, chosen: chosenCount('wk') },
  { id: 'rtk' as const, name: 'RTK', about: 'Heisig', icon: mdiBookOpenPageVariantOutline, tone: 'blue' as const, chosen: chosenCount('rtk') },
  { id: 'klc' as const, name: 'KLC', about: 'Kodansha', icon: mdiBookOpenPageVariantOutline, tone: 'green' as const, chosen: chosenCount('klc') },
  { id: 'jpdb' as const, name: 'JPDB', about: 'JPDB.io', icon: mdiTrendingUp, tone: 'yellow' as const, chosen: chosenCount('jpdb') },
  { id: 'frequency' as const, name: t('myKanji.frequency'), about: t('study.source.first.commonAbout'), icon: mdiTrendingUp, tone: 'plain' as const, chosen: chosenCount('frequency') },
  { id: 'strokes' as const, name: t('kanjiIndex.byStrokes'), about: '1 – 29', icon: mdiDraw, tone: 'plain' as const, chosen: chosenCount('strokes') },
]);

const currentRows = computed(() => (props.group ? (rowsByKind.value[props.group] ?? []) : []));

async function ensureCatalog(signal?: AbortSignal) {
  if (index.value.length) return;
  const data = await $fetch<GridResponse>('/v1/user/vocabulary/kanji', { query: { catalog: 1 }, signal });
  if (!signal?.aborted) index.value = data.index;
}

watch(
  [() => props.group, query],
  async ([kind, search], _, cleanup) => {
    const controller = new AbortController();
    const signal = controller.signal;
    cleanup(() => controller.abort());
    error.value = false;
    if (kind === 'custom' || kind === 'more') {
      loading.value = false;
      return;
    }
    loading.value = true;
    try {
      await ensureCatalog(signal);
      if (kind && kind in kanjiFiles && !loadedFiles.value[kind as keyof typeof kanjiFiles]) {
        const data = await loadKanjiGroups(kind as keyof typeof kanjiFiles);
        if (!signal.aborted) loadedFiles.value = { ...loadedFiles.value, [kind]: data };
      } else if (kind === 'media') {
        if (search.trim()) await new Promise((resolve) => setTimeout(resolve, 250));
        if (signal.aborted) return;
        const data = await sdk.listMedia({ query: search.trim() || undefined, take: 15 });
        if (!signal.aborted) titles.value = data.media;
      }
    } catch {
      if (!signal.aborted) error.value = true;
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  },
  { immediate: true },
);

function mediaSource(item: Media, characters: string): SourceName {
  return {
    kanji: {
      name: Array.from(mediaName(item)).slice(0, 70).join(''),
      characters,
      skill: 'writing',
      unit: 'word',
    },
  };
}
function isMediaChosen(item: Media): boolean {
  const chars = mediaCache.value[item.publicId];
  return Boolean(chars && props.chosenByCharacters.has(chars));
}
async function toggleMedia(item: Media) {
  let chars = mediaCache.value[item.publicId];
  if (!chars) {
    busyMedia.value = item.publicId;
    try {
      const data = await $fetch<{ characters: string }>('/v1/user/vocabulary/kanji', { query: { media: item.publicId } });
      chars = [...new Set(data.characters.match(/\p{Unified_Ideograph}/gu) ?? [])].join('');
      mediaCache.value = { ...mediaCache.value, [item.publicId]: chars };
    } catch {
      error.value = true;
      return;
    } finally {
      busyMedia.value = '';
    }
  }
  if (!chars) return;
  emit('toggle', mediaSource(item, chars));
}
</script>

<template>
  <ul v-if="group === null" class="lists">
    <li v-for="item in categories" :key="item.id">
      <StudyNewWay
        :name="item.name"
        :about="item.about"
        :icon="item.icon"
        :tone="item.tone"
        :chosen="item.chosen"
        :data-testid="`study-kanji-${item.id}`"
        @click="emit('open', item.id)"
      />
    </li>
  </ul>
  <ul v-else-if="group === 'more'" class="lists">
    <li v-for="item in moreCategories" :key="item.id">
      <StudyNewWay
        :name="item.name"
        :about="item.about"
        :icon="item.icon"
        :tone="item.tone"
        :chosen="item.chosen"
        :data-testid="`study-kanji-${item.id}`"
        @click="emit('open', item.id)"
      />
    </li>
  </ul>
  <div v-else-if="group === 'custom'" class="kanji-custom">
    <textarea
      v-model="customText"
      class="nd-input kanji-custom__input"
      rows="6"
      lang="ja"
      spellcheck="false"
      :aria-label="t('study.kanji.custom')"
      :placeholder="t('study.kanji.customPlaceholder')"
      data-testid="study-kanji-paste"
    />
  </div>
  <div v-else-if="group === 'media'" class="kanji-media">
    <div class="kanji-media__search">
      <UiBaseIcon :path="mdiMagnify" w="w-5" h="h-5" :size="20" />
      <input
        v-model="query"
        type="search"
        autocomplete="off"
        spellcheck="false"
        :placeholder="t('study.new.search')"
        :aria-label="t('study.new.search')"
      />
    </div>
    <p v-if="error" role="alert" class="kanji-state">{{ t('myKanji.failed') }}</p>
    <span v-else-if="loading" class="nd-spinner kanji-wait" role="status" :aria-label="t('study.loading')" />
    <p v-else-if="!titles.length" class="kanji-state">{{ t('study.new.noShows') }}</p>
    <ul v-else class="lists">
      <li v-for="item in titles" :key="item.publicId">
        <StudyNewPick
          :name="mediaName(item)"
          :about="mediaCache[item.publicId] ? t('study.kanji.count', { count: formatNumber(Array.from(mediaCache[item.publicId] ?? '').length) }) : undefined"
          :chosen="isMediaChosen(item)"
          :disabled="busyMedia === item.publicId"
          @click="toggleMedia(item)"
        />
      </li>
    </ul>
  </div>
  <p v-else-if="error" role="alert" class="kanji-state">{{ t('myKanji.failed') }}</p>
  <span v-else-if="loading && !currentRows.length" class="nd-spinner kanji-wait" role="status" :aria-label="t('study.loading')" />
  <p v-else-if="!currentRows.length" class="kanji-state">{{ t('myKanji.empty') }}</p>
  <ul v-else class="lists">
    <li v-for="row in currentRows" :key="row.id">
      <StudyNewPick
        :name="row.name"
        :about="row.about"
        :chosen="has(row.source)"
        :disabled="row.isOut && !has(row.source)"
        :data-testid="`study-kanji-pick-${row.id}`"
        @click="emit('toggle', row.source)"
      />
    </li>
  </ul>
</template>

<style scoped>
.lists {
  display: grid;
  gap: 12px;
}

.kanji-custom__input {
  width: 100%;
  min-height: 200px;
  padding: 16px;
  font-size: 16px;
  line-height: 1.7;
  resize: vertical;
}

.kanji-media {
  display: grid;
  gap: 14px;
}

.kanji-media__search {
  position: relative;
  display: flex;
  height: 40px;
  align-items: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink-faint);
}

.kanji-media__search:focus-within {
  border-color: var(--input-focus-ring);
}

.kanji-media__search > :first-child {
  position: absolute;
  inset-inline-start: 12px;
  pointer-events: none;
}

.kanji-media__search input {
  width: 100%;
  height: 100%;
  padding-inline: 41px 12px;
  background: none;
  font-size: 15px;
  color: var(--ink);
}

.kanji-media__search input:focus {
  outline: none;
}

.kanji-state {
  padding-block: 24px;
  text-align: center;
  color: var(--ink-muted);
}

.kanji-wait {
  margin: 48px auto;
}

@media (max-width: 640px) {
  .lists {
    gap: 10px;
  }

  .kanji-custom__input {
    border-color: transparent;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .kanji-media__search {
    border-color: transparent;
    border-radius: 12px;
    background: var(--study-panel);
  }

  .kanji-media__search input {
    font-size: 16px;
  }
}
</style>
