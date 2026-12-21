<script setup lang="ts">
import { useLocalStorage } from '@vueuse/core';
import { grammarComboKey, useGrammarAccess } from '~/composables/useGrammarAccess';
import { useSearchGrammarCatalog } from '~/composables/useSearchGrammarCatalog';
import { filterGrammarCatalog } from '~/utils/searchPopover';
import type { SearchableGrammarLevel, SearchableGrammarPoint } from '~/utils/grammar';
import type { MediaGrammarCounts } from '~~/server/api/media/grammar/[publicId].get';

const props = defineProps<{ publicId: string; statistics?: boolean }>();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const { formatNumber } = useFormat();
const catalog = useSearchGrammarCatalog();
const access = useGrammarAccess();
const { openLoginModal } = useLoginModal();
const preferred = useLocalStorage<SearchableGrammarLevel | 'all'>('media-grammar-level', 'all', {
  initOnMounted: true,
  writeDefaults: false,
});
const expanded = ref(false);
const term = ref('');
const listId = useId();
const { data, error, refresh } = useFetch<MediaGrammarCounts>(`/api/media/grammar/${props.publicId}`, {
  server: false,
  lazy: true,
});
onMounted(() => { void catalog.load(); });
const failed = computed(() => error.value || catalog.failed.value);
function retry() {
  if (error.value) void refresh();
  if (catalog.failed.value) void catalog.load();
}

const points = computed(() => {
  const rows: SearchableGrammarPoint[] = [];
  for (const entry of data.value?.counts ?? []) {
    const point = catalog.bySlug.value.get(entry.slug);
    if (point && point.searchSlug === entry.slug && entry.count > 0) {
      rows.push({ ...point, sentences: entry.count });
    }
  }
  return rows.sort((a, b) => b.sentences - a.sentences || a.slug.localeCompare(b.slug));
});
const emit = defineEmits<{ figures: [value: { id: string; grammar: number; kanji?: number }] }>();
watchEffect(() => {
  if (!props.statistics && data.value && catalog.loaded.value) {
    emit('figures', { id: props.publicId, grammar: points.value.length, kanji: data.value.uniqueKanji });
  }
});
const colors = { N5: '#89b39b', N4: '#80aab7', N3: '#c4af73', N2: '#cc906e', N1: '#c97578' };
const totals = computed(() => {
  const counts = { N5: 0, N4: 0, N3: 0, N2: 0, N1: 0, NON_JLPT: 0 };
  for (const point of points.value) counts[point.level] += point.sentences;
  return counts;
});
const jlpt = Object.keys(colors) as (keyof typeof colors)[];
const levels = computed<SearchableGrammarLevel[]>(() => totals.value.NON_JLPT ? [...jlpt, 'NON_JLPT'] : jlpt);
const bars = computed(() => {
  const total = jlpt.reduce((sum, level) => sum + totals.value[level], 0);
  const format = new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 1 });
  return jlpt.map((level) => {
    const count = totals.value[level];
    const ratio = total ? count / total : 0;
    return { level, count, ratio, label: count && ratio < 0.001 ? '<' + format.format(0.001) : format.format(ratio) };
  });
});
const selected = computed(() => {
  const level = preferred.value;
  return level !== 'all' && points.value.some((p) => p.level === level) ? level : null;
});
const scoped = computed(() => points.value.filter((point) => !selected.value || point.level === selected.value));
const visible = computed(() => expanded.value ? filterGrammarCatalog(scoped.value, term.value) : scoped.value.slice(0, 5));
const levelLabel = (level: SearchableGrammarLevel) =>
  level === 'NON_JLPT' ? t('searchFilters.grammarLevelNonJlpt') : level;

function choose(level: SearchableGrammarLevel | null) {
  preferred.value = selected.value === level ? 'all' : (level ?? 'all');
  term.value = '';
}
function toggleList() {
  expanded.value = !expanded.value;
  term.value = '';
}
async function search(point: SearchableGrammarPoint) {
  const gate = access.gateFor(grammarComboKey([point.searchSlug], []));
  if (gate === 'locked-sign-in') return openLoginModal('grammar_combo');
  if (gate === 'locked-patreon') {
    await access.refresh();
    if (access.gateFor(grammarComboKey([point.searchSlug], [])) === 'locked-patreon') return navigateTo(localePath('/plus'));
  }
  return navigateTo({ path: localePath('/search'), query: { media: props.publicId, grammar: point.name } });
}
</script>

<template>
  <section v-if="statistics || failed || points.length" data-testid="media-grammar" class="mt-4 min-w-0 rounded-xl border border-hairline bg-card-background p-4 text-sm text-ink sm:p-5">
    <div :class="statistics ? 'flex flex-wrap items-center justify-between gap-2' : 'grammar-head'">
      <h2 class="text-sm font-semibold tracking-tight text-ink sm:text-[0.9375rem]">{{ t(statistics ? 'mediaGrammar.title' : 'searchFilters.grammarTitle') }}</h2>
      <span v-if="statistics && !failed && data" class="text-xs tabular-nums text-ink-muted">
        {{ t('mediaGrammar.tagged', { n: formatNumber(data.sentences) }) }}
      </span>
      <div v-if="!statistics && !failed && points.length" class="grammar-levels text-ink-muted">
        <button type="button" :aria-pressed="!selected" :aria-controls="listId"
          class="hover:text-ink aria-pressed:text-ink"
          @click="choose(null)">{{ t('searchFilters.grammarLevelAll') }}</button>
        <button v-for="level in levels" :key="level" type="button" :aria-pressed="selected === level"
          :aria-controls="listId" :disabled="!totals[level]"
          class="enabled:hover:text-ink disabled:opacity-40 aria-pressed:text-ink"
          @click="choose(level)">{{ levelLabel(level) }}</button>
      </div>
      <button v-if="!statistics && !failed && (expanded || scoped.length > 5)" type="button"
        class="grammar-toggle text-xs font-medium text-ink-muted hover:text-ink hover:underline"
        :aria-controls="listId" :aria-expanded="expanded" @click="toggleList">
        {{ t(expanded ? 'mediaGrammar.less' : 'mediaGrammar.all', { n: formatNumber(scoped.length) }) }}
        <span aria-hidden="true">{{ expanded ? '−' : '＋' }}</span>
      </button>
    </div>
    <p v-if="failed" class="mt-2 text-ink-muted">
      {{ t('searchFilters.grammarUnavailable') }}
      <button type="button" class="ms-2 font-medium text-ink hover:underline" @click="retry">{{ t('episodePrep.retry') }}</button>
    </p>
    <p v-else-if="!points.length" role="status" class="mt-2 text-ink-muted">
      {{ t(data && catalog.loaded.value ? 'searchFilters.grammarNoMatches' : 'searchRecents.loading') }}
    </p>
    <div v-else class="min-w-0" :class="statistics ? 'mt-3 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:gap-6' : 'mt-2'">
      <div v-if="statistics">
        <div class="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-muted">{{ t('mediaGrammar.distribution') }}</h3>
          <button type="button" class="text-xs font-medium text-ink-muted hover:text-ink hover:underline" :aria-pressed="!selected" @click="choose(null)">
            {{ t('searchFilters.grammarLevelAll') }}
          </button>
        </div>
        <button
          v-for="bar in bars" :key="bar.level" type="button"
          :disabled="!bar.count" :aria-pressed="selected === bar.level" :aria-controls="listId"
          class="flex min-h-8 w-full items-center gap-3 rounded-md px-1.5 tabular-nums enabled:hover:bg-control-hover disabled:opacity-50 aria-pressed:bg-surface-lift"
          @click="choose(bar.level)"
        >
          <span class="w-6 text-start text-xs font-semibold">{{ bar.level }}</span>
          <span class="h-2 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
            <span class="block h-full rounded-full" :style="{ width: bar.ratio * 100 + '%', backgroundColor: colors[bar.level] }" />
          </span>
          <span class="w-16 text-end text-xs text-ink-muted">{{ bar.label }}</span>
        </button>
        <p class="mt-2 text-xs leading-relaxed text-ink-muted">{{ t('mediaGrammar.method') }}</p>
        <button v-if="totals.NON_JLPT" type="button" class="mt-1.5 rounded px-1.5 py-0.5 text-xs text-ink-muted hover:text-ink hover:underline aria-pressed:bg-surface-lift aria-pressed:text-ink"
          :aria-controls="listId" :aria-pressed="selected === 'NON_JLPT'" @click="choose('NON_JLPT')">
          {{ levelLabel('NON_JLPT') }}
        </button>
      </div>
      <div :id="listId" class="min-w-0"
        :class="{ 'border-t border-hairline pt-4 lg:border-s lg:border-t-0 lg:ps-6 lg:pt-0': statistics }">
        <div v-if="statistics" class="flex items-baseline justify-between gap-2" aria-live="polite">
          <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-muted">{{ t('mediaGrammar.unique') }}<span v-if="selected"> · {{ levelLabel(selected) }}</span></h3>
          <strong class="text-sm tabular-nums">{{ formatNumber(scoped.length) }}</strong>
        </div>
        <h3 v-if="!expanded" :class="statistics ? 'mb-2 mt-3 text-xs text-ink-muted' : 'sr-only'">{{ t('mediaGrammar.frequent') }}</h3>
        <input v-else v-model="term" type="search" :aria-label="t('mediaGrammar.find')" :placeholder="t('mediaGrammar.find')"
          class="my-2 w-full rounded-lg border border-hairline bg-transparent px-3 py-1.5 text-sm focus:border-open focus:outline-none" />
        <div :class="expanded ? 'max-h-72 overflow-y-auto overscroll-contain' : statistics ? 'flex flex-wrap gap-2' : 'grammar-strip'">
          <button v-for="point in visible" :key="point.searchSlug" type="button" :title="point.meaning"
            :data-grammar="point.searchSlug"
            class="min-w-0 transition-colors"
            :class="[
              expanded || statistics ? 'flex min-h-8 max-w-full items-center gap-2 rounded-lg border border-hairline/70 px-2.5 py-1.5 text-start hover:border-ink-muted/50 hover:bg-control-hover' : 'grammar-point',
              expanded ? 'w-full border-none' : statistics ? 'bg-surface-lift/60' : '',
            ]" @click="search(point)">
            <span lang="ja" class="font-medium text-ink">{{ point.pattern }}</span>
            <template v-if="expanded">
              <span class="min-w-0 flex-1 truncate text-xs text-ink-muted">{{ point.meaning }}</span>
              <span class="rounded bg-surface-lift px-1.5 py-0.5 text-[11px] font-medium text-ink-muted">{{ levelLabel(point.level) }}</span>
            </template>
            <span class="text-xs tabular-nums text-ink-muted">{{ formatNumber(point.sentences) }}<template v-if="!expanded && !statistics"> {{ t('tokenTooltip.kanjiSentenceCount', point.sentences) }}</template></span>
          </button>
          <p v-if="!visible.length" class="py-2 text-ink-muted">{{ t('searchFilters.grammarNoMatches') }}</p>
        </div>
        <button v-if="statistics && (expanded || scoped.length > 5)" type="button" class="mt-2.5 min-h-8 text-xs font-medium text-ink-muted hover:text-ink hover:underline"
          :aria-expanded="expanded" @click="toggleList">
          {{ t(expanded ? 'mediaGrammar.less' : 'mediaGrammar.all', { n: formatNumber(scoped.length) }) }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.grammar-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: .5rem 1.5rem;
}
.grammar-levels {
  display: flex;
  flex-wrap: wrap;
  gap: .25rem;
  font-size: .8125rem;
  font-weight: 500;
}
.grammar-levels button {
  position: relative;
  min-height: 2rem;
  padding-inline: .55rem;
}
.grammar-levels button[aria-pressed='true']::after {
  content: '';
  position: absolute;
  inset: auto .55rem 0;
  height: 2px;
  background: currentColor;
  border-radius: 2px;
}
.grammar-toggle {
  margin-inline-start: auto;
  min-height: 2rem;
}
.grammar-strip {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  padding-top: .5rem;
}
.grammar-point {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: .25rem;
  padding: .375rem .75rem;
  border-radius: .5rem;
  overflow-wrap: anywhere;
}
.grammar-point + .grammar-point::before {
  content: '';
  position: absolute;
  inset-block: 16%;
  inset-inline-start: 0;
  width: 1px;
  background: var(--line);
}
.grammar-point [lang='ja'] {
  font-size: 1.1875rem;
  line-height: 1.5;
  font-weight: 600;
  text-wrap: balance;
}
.grammar-point:is(:hover, :focus-visible) {
  background: color-mix(in srgb, currentColor 6%, transparent);
}
@media (max-width: 767px) {
  .grammar-levels {
    order: 1;
    flex-basis: 100%;
    column-gap: 0;
  }
  .grammar-levels button { padding-inline: .45rem; }
  .grammar-strip { display: flex; flex-wrap: wrap; gap: .5rem; padding-top: .25rem; }
  .grammar-point {
    flex-direction: row;
    gap: .5rem;
    padding: .5rem .625rem;
    background: color-mix(in srgb, currentColor 5%, transparent);
  }
  .grammar-point [lang='ja'] { font-size: 1rem; }
  .grammar-point + .grammar-point::before { display: none; }
}
</style>
