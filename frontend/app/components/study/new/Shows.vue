<script setup lang="ts">
import { mdiCheck, mdiMagnify } from '@mdi/js';
import { type SourceName, sourceOfShow } from '~/utils/study';

/** The shows to learn from: the easiest for the reader, or the ones they look for. */
const props = defineProps<{
  has: (source: SourceName) => boolean;
  /** The deck has it already. */
  isHere: (source: SourceName) => boolean;
  /** They know no words, so how many of a show they know says nothing. */
  fromZero: boolean;
  /** Only shows of this kind, when they said what they like to watch. */
  category?: string | null;
  /** What the reader has is not here yet. */
  waiting?: boolean;
}>();
const emit = defineEmits<{ toggle: [source: SourceName] }>();

/** As many as the window shows at once. */
const PLACES = 12;

const { t } = useI18n();
const { formatPercent } = useFormat();
const { sourceTitle } = useStudySourceName();
const { ideas, percentOf, failed: noIdeas, load } = useShowIdeas();
const { query, results, searched, loading, failed } = useMediaSearch('study:title-search-failed');
const { loadMediaComprehension } = useVocabulary();
onMounted(load);
watch(results, (found) => {
  if (found.length > 0 && !props.fromZero) void loadMediaComprehension(found.map(({ publicId }) => publicId));
});

const isSearching = computed(() => searched.value !== '' || (query.value.trim() !== '' && loading.value));
const shows = computed(() =>
  (isSearching.value ? results.value.filter(({ category }) => category !== 'YOUTUBE') : ideas.value)
    .filter(({ category }) => !props.category || category === props.category)
    .map((media) => ({ source: sourceOfShow(media), percent: percentOf(media) }))
    .filter(({ source }) => !props.isHere(source)),
);
const label = computed(() => {
  if (isSearching.value) return t('study.new.results');
  return t(props.fromZero ? 'study.new.easiest' : 'study.new.easiestForYou');
});
const what = ({ media }: SourceName) =>
  media && !media.film ? t('study.source.episodes', { count: media.episodes }, media.episodes) : t('study.source.kind.film');
</script>

<template>
  <div class="shows">
    <div class="shows__search">
      <UiBaseIcon :path="mdiMagnify" w="w-5" h="h-5" :size="20" />
      <input v-model="query" type="search" :placeholder="t('study.new.search')" :aria-label="t('study.new.search')" autocomplete="off" spellcheck="false" data-testid="study-show-search" />
    </div>
    <p class="shows__label" role="status">{{ label }}</p>
    <ul v-if="!waiting && shows.length > 0" class="shows__all">
      <li v-for="{ source, percent } in shows" :key="source.media?.publicId">
        <button type="button" class="show" :aria-pressed="has(source)" :data-testid="`study-show-${source.media?.publicId}`" @click="emit('toggle', source)">
          <span class="show__cover">
            <img :src="source.media?.coverUrl" alt="" loading="lazy" decoding="async" />
            <i v-if="has(source)"><UiBaseIcon :path="mdiCheck" w="w-[18px]" h="h-[18px]" :size="18" /></i>
          </span>
          <b>{{ sourceTitle(source) }}</b>
          <small><span>{{ what(source) }}</span><strong v-if="!fromZero && percent !== null">{{ formatPercent(Math.round(percent) / 100) }}</strong></small>
          <StudySourceBar v-if="!fromZero" :total="100" :mature="percent ?? 0" class="show__bar" />
        </button>
      </li>
    </ul>
    <p v-else-if="!waiting && (isSearching ? failed : noIdeas)" class="shows__none">
      {{ t(isSearching ? 'study.new.searchFailed' : 'study.new.noIdeas') }}
    </p>
    <p v-else-if="!waiting && searched && !loading" class="shows__none">{{ t('study.new.noShows') }}</p>
    <div v-else class="shows__all animate-pulse" role="status" :aria-label="t('study.loading')" data-testid="study-shows-loading">
      <div v-for="place in PLACES" :key="place" class="place" aria-hidden="true"><span class="show__cover" /><span /><span /></div>
    </div>
  </div>
</template>

<style scoped>
.shows__search {
  position: relative;
  display: flex;
  height: 40px;
  align-items: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink-faint);
}

.shows__search:focus-within {
  border-color: var(--input-focus-ring);
}

.shows__search > :first-child {
  position: absolute;
  inset-inline-start: 12px;
  pointer-events: none;
}

.shows__search input {
  width: 100%;
  height: 100%;
  padding-inline: 41px 12px;
  background: none;
  font-size: 15px;
  color: var(--ink);
}

.shows__search input:focus {
  outline: none;
}

.shows__label {
  margin: 24px 0 10px;
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

.shows__all {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 22px 16px;
}

.shows__none {
  padding-block: 24px;
  text-align: center;
  color: var(--ink-muted);
}

/* Where a show will be: its cover, its name and what it is. */
.place > :not(.show__cover) {
  display: block;
  width: 85%;
  height: 12px;
  margin-top: 13px;
  border-radius: 4px;
  background: var(--study-track);
}

.place > :last-child {
  width: 55%;
  height: 10px;
  margin-top: 10px;
}

.show {
  display: block;
  width: 100%;
  text-align: start;
}

.show__cover {
  position: relative;
  display: block;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 8px;
  background: var(--study-track);
}

.show__cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.show:hover .show__cover img {
  filter: brightness(1.1);
}

.show[aria-pressed='true'] .show__cover::after {
  position: absolute;
  inset: 0;
  border: 2px solid var(--ink);
  border-radius: inherit;
  content: '';
}

.show__cover i {
  position: absolute;
  top: 8px;
  z-index: 1;
  display: grid;
  width: 22px;
  height: 22px;
  inset-inline-end: 8px;
  place-items: center;
  border-radius: 50%;
  background: var(--ink);
  color: var(--background);
}

.show b {
  display: -webkit-box;
  overflow: hidden;
  margin: 9px 0 2px;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-size: 14px;
  font-weight: 600;
  line-height: 19px;
  overflow-wrap: anywhere;
}

.show small {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  color: var(--ink-muted);
}

.show strong {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

.show__bar {
  height: 4px;
  margin-top: 4px;
}

@media (max-width: 860px) {
  .shows__all {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .shows__search {
    border-color: transparent;
    border-radius: 12px;
    background: var(--study-panel);
  }

  /* Any smaller and the iPhone zooms in. */
  .shows__search input {
    font-size: 16px;
  }

  .shows__all {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 18px 12px;
  }
}

@media (max-width: 350px) {
  .shows__all {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
