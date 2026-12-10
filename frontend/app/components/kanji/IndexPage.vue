<script setup lang="ts">
import type { LevelRowItem } from '~/components/learn/LevelRow.vue';
import { learnQuery } from '#shared/utils/learnSearch';
import { DEFAULT_OG_IMAGE_PATH } from '~/utils/metaTags';
import { buildKanjiIndexPath, buildKanjiPath, KANJI_INDEX_GROUPINGS, type KanjiIndexGrouping } from '~/utils/routes';
import { glossLanguageFor } from '~/utils/wordCard';

/**
 * The kanji index (task 44): every jōyō and JLPT kanji, one group at a time, by JLPT level (N5 first), school grade,
 * Kanji Kentei level or stroke count. Each kanji is a tile leading to its own page, so this is how readers browse kanji by level and how search
 * engines reach the 2,136 kanji pages. The group is in the path (`/kanji/grade/g3`, JLPT N5 the bare `/kanji`), each
 * group a plain link, so every group is its own crawlable page; a group that does not exist is a 404. The search box
 * looks through every kanji (`?q=たべる`), whatever the group.
 */
const props = defineProps<{ by: KanjiIndexGrouping; group: string }>();
interface IndexKanji {
  character: string;
  reading: string | null;
  meaning: string | null;
  jlpt: number | null;
}
type Grouping = KanjiIndexGrouping;
const GROUPINGS = KANJI_INDEX_GROUPINGS;

interface IndexAnswer {
  by: Grouping;
  level: string;
  groups: Array<{ id: string; count: number }>;
  kanji: IndexKanji[];
}

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();

const by = computed(() => props.by);
const level = computed(() => props.group);
const query = computed(() => learnQuery(route.query.q));
const glossLocale = computed(() => glossLanguageFor(locale.value));

/** Searching keeps the grouping and group in the address, so clearing the box goes back to them. */
const setQuery = (value: string) => {
  const { q: _q, ...rest } = route.query;
  void router.replace({ query: value ? { ...rest, q: value } : rest });
};

const { data, error } = await useAsyncData(
  () => `kanji-index-${glossLocale.value}-${by.value}-${level.value}-${query.value}`,
  () =>
    $fetch<IndexAnswer>('/api/dictionary/kanji-index', {
      query: {
        locale: glossLocale.value,
        by: by.value,
        level: level.value,
        ...(query.value ? { q: query.value } : {}),
      },
    }),
  { server: true, lazy: false, watch: [by, level, query] },
);
if (error.value) throw createError({ statusCode: 503, statusMessage: 'Dictionary temporarily unavailable' });
// The index answers an unknown group with the grouping's first one: that address is not a page.
if (data.value && (data.value.by !== by.value || data.value.level !== level.value)) {
  throw createError({ statusCode: 404, statusMessage: 'Kanji group not found' });
}

/** The Kanji Kentei level of a group id: `k10` is 10級, `kp2` is 準2級. */
const kankenLabel = (id: string) => `${id.startsWith('kp') ? '準' : ''}${id.replace(/^kp?/, '')}級`;

/** A group's name: N5…N1 and "no JLPT level"; grade 1…6, secondary school, and other kanji; Kanken 10級…1級 and
 *  "no Kanken level"; "5 strokes". */
const groupLabel = (id: string) => {
  if (/^n\d$/.test(id)) return id.toUpperCase();
  if (id === 'knone') return t('kanjiIndex.noKanken');
  if (/^kp?\d+$/.test(id)) return `${t('kanjiIndex.byKanken')} ${kankenLabel(id)}`;
  if (/^s\d+$/.test(id)) return t('kanjiIndex.strokeGroup', { count: Number(id.slice(1)) });
  if (/^g\d$/.test(id)) return t('tokenTooltip.kanjiGrade', { grade: Number(id.slice(1)) });
  if (id === 'secondary') return t('kanjiIndex.secondary');
  if (id === 'none') return t('kanjiIndex.noJlpt');
  return t('tokenTooltip.kanjiOther');
};

/** A group's button: the stroke count alone (its size only in the tooltip), as about thirty buttons share the row;
 *  otherwise its name. */
const groupButton = (id: string) => {
  if (/^s\d+$/.test(id)) return id.slice(1);
  if (/^kp?\d+$/.test(id)) return kankenLabel(id);
  return groupLabel(id);
};

const groupingLabel = (grouping: Grouping) =>
  ({
    jlpt: 'JLPT',
    grade: t('kanjiIndex.byGrade'),
    kanken: t('kanjiIndex.byKanken'),
    strokes: t('kanjiIndex.byStrokes'),
  })[grouping];

const groupPath = (id: string) => localePath(buildKanjiIndexPath(by.value, id));

/** The group row: stroke pills show the number alone (about thirty share the row), the others their size too. */
const groupItems = computed<LevelRowItem[]>(() =>
  (data.value?.groups ?? []).map((group) => ({
    id: group.id,
    label: groupButton(group.id),
    count: by.value === 'strokes' ? undefined : String(group.count),
    title: `${groupLabel(group.id)} · ${group.count}`,
    to: groupPath(group.id),
  })),
);
const kanjiPath = (character: string) => localePath(buildKanjiPath(character));

const currentLabel = computed(() => (data.value ? groupLabel(data.value.level) : ''));
const title = computed(() => t('seo.kanjiIndex.title', { group: currentLabel.value }));
const description = computed(() =>
  t('seo.kanjiIndex.description', { group: currentLabel.value, count: data.value?.kanji.length ?? 0 }),
);

const requestOrigin = useRequestURL().origin;

useSeoMeta({
  title: () => title.value,
  description: () => description.value,
  ogTitle: () => title.value,
  ogDescription: () => description.value,
  // Each group shares its own image (server/routes/og/kanji-index); the default one until the group is known.
  ogImage: () =>
    data.value
      ? `${requestOrigin}/og/kanji-index/${data.value.by}-${data.value.level}.png`
      : `${requestOrigin}${DEFAULT_OG_IMAGE_PATH}`,
  ogImageWidth: () => (data.value ? 1200 : undefined),
  ogImageHeight: () => (data.value ? 630 : undefined),
  twitterCard: 'summary_large_image',
  twitterTitle: () => title.value,
  twitterDescription: () => description.value,
});
</script>

<template>
  <div class="nd-page kanji-index px-4 md:px-0 pb-16 pt-8">
    <header class="kanji-index__head">
      <!-- A search looks through every kanji, so its heading names no group. -->
      <h1 class="kanji-index__title">{{ query || !currentLabel ? $t('kanjiIndex.title') : $t('learn.heading.kanji', { group: currentLabel }) }}</h1>

      <div class="kanji-index__tools">
        <!-- How to group them: the ways a learner already counts their kanji. -->
        <nav class="kanji-index__by" :aria-label="$t('kanjiIndex.groupBy')">
          <NuxtLink
            v-for="grouping in GROUPINGS"
            :key="grouping"
            :to="localePath(buildKanjiIndexPath(grouping))"
            class="kanji-index__by-option"
            :aria-current="by === grouping ? 'page' : undefined"
            :data-testid="`kanji-index-by-${grouping}`"
          >{{ groupingLabel(grouping) }}</NuxtLink>
        </nav>
        <LearnSearchBox :model-value="query" surface="kanji" @update:model-value="setQuery" />
      </div>
    </header>

    <template v-if="data">
      <LearnLevelRow
        :items="groupItems"
        :current="query ? '' : data.level"
        :label="$t('kanjiIndex.groups')"
        test-id="kanji-index-group"
      />

      <p v-if="query && data.kanji.length === 0" class="kanji-index__empty">{{ $t('learn.noResults') }}</p>

      <ul class="kanji-index__grid nd-level" :data-level="data.level">
        <li v-for="kanji in data.kanji" :key="kanji.character">
          <NuxtLink
            :to="kanjiPath(kanji.character)"
            class="kanji-index__tile"
            :class="{ 'nd-level': query && kanji.jlpt }"
            :data-level="query && kanji.jlpt ? `n${kanji.jlpt}` : undefined"
            data-testid="kanji-index-tile"
          >
            <span v-if="query && kanji.jlpt" class="kanji-index__level">N{{ kanji.jlpt }}</span>
            <span class="kanji-index__kanji" lang="ja">{{ kanji.character }}</span>
            <span v-if="kanji.reading" class="kanji-index__reading" lang="ja">{{ kanji.reading }}</span>
            <span v-if="kanji.meaning" class="kanji-index__meaning">{{ kanji.meaning }}</span>
          </NuxtLink>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.kanji-index__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  margin-bottom: 16px;
}

.kanji-index__title {
  font-size: 32px;
  font-weight: 800;
  color: var(--ink);
}

.kanji-index__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}

.kanji-index__empty {
  padding: 32px 0;
  text-align: center;
  color: var(--ink-muted);
}

.kanji-index__level {
  position: absolute;
  top: 6px;
  right: 8px;
  font-size: 11px;
  font-weight: 700;
  color: var(--level);
}

.kanji-index__by {
  display: inline-flex;
  flex-wrap: wrap;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 999px;
}

.kanji-index__by-option {
  padding: 5px 16px;
  border-radius: 999px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-muted);
}

.kanji-index__by-option[aria-current='page'] {
  background: var(--surface-lift);
  color: var(--ink);
}

.kanji-index__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: 8px;
}

.kanji-index__tile {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  height: 100%;
  padding: 12px 6px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  text-align: center;
  transition:
    border-color 0.12s ease,
    background-color 0.12s ease;
}

.kanji-index__tile:hover {
  border-color: var(--level);
  background: var(--surface-lift);
}

.kanji-index__tile:focus-visible,
.kanji-index__by-option:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

.kanji-index__kanji {
  font-size: 32px;
  line-height: 1.2;
  color: var(--ink);
}

.kanji-index__reading {
  font-size: 12px;
  color: var(--ink-muted);
}

.kanji-index__meaning {
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--ink-faint);
}

@media (max-width: 640px) {
  .kanji-index__grid {
    grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  }

  .kanji-index__kanji {
    font-size: 28px;
  }
}
</style>
