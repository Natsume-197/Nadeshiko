<script setup lang="ts">
import { mdiCreation } from '@mdi/js';
import { useLocalStorage } from '@vueuse/core';
import { grammarComboKey, useGrammarAccess } from '~/composables/useGrammarAccess';
import { useSearchGrammarCatalog } from '~/composables/useSearchGrammarCatalog';
import { filterGrammarCatalog, OPERATOR_HUES } from '~/utils/searchPopover';
import type { SearchableGrammarLevel, SearchableGrammarPoint } from '~/utils/grammar';
import type { MediaGrammarCounts } from '~~/server/api/media/grammar/[publicId].get';

const props = defineProps<{ publicId: string }>();
const { t } = useI18n();
const localePath = useLocalePath();
const { formatNumber } = useFormat();
const catalog = useSearchGrammarCatalog();
const access = useGrammarAccess();
const { openLoginModal } = useLoginModal();

const preferred = useLocalStorage<SearchableGrammarLevel | 'all'>('media-grammar-level', 'all', {
  initOnMounted: true,
  writeDefaults: false,
});
const term = ref('');

const { data, error, refresh } = useFetch<MediaGrammarCounts>(`/api/media/grammar/${props.publicId}`, {
  server: false,
  lazy: true,
});
onMounted(() => {
  void catalog.load();
});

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

const jlptLevels = ['N5', 'N4', 'N3', 'N2', 'N1'] as const;
const pointCountsByLevel = computed(() => {
  const counts: Record<SearchableGrammarLevel, number> = {
    N5: 0,
    N4: 0,
    N3: 0,
    N2: 0,
    N1: 0,
    NON_JLPT: 0,
  };
  for (const point of points.value) counts[point.level] += 1;
  return counts;
});

const levels = computed<SearchableGrammarLevel[]>(() => {
  const active: SearchableGrammarLevel[] = jlptLevels.filter((lvl) => pointCountsByLevel.value[lvl] > 0);
  if (pointCountsByLevel.value.NON_JLPT > 0) active.push('NON_JLPT');
  return active;
});

const selected = computed(() => {
  const level = preferred.value;
  return level !== 'all' && pointCountsByLevel.value[level] > 0 ? level : null;
});

const scoped = computed(() => points.value.filter((point) => !selected.value || point.level === selected.value));
const visible = computed(() => (term.value.trim() ? filterGrammarCatalog(scoped.value, term.value) : scoped.value));
const isPlusGated = computed(() => {
  const first = points.value[0];
  return first ? access.gateFor(grammarComboKey([first.searchSlug], [])) === 'locked-patreon' : false;
});

const levelLabel = (level: SearchableGrammarLevel) =>
  level === 'NON_JLPT' ? t('searchFilters.grammarLevelNonJlpt') : level;

function choose(level: SearchableGrammarLevel | null) {
  preferred.value = selected.value === level ? 'all' : (level ?? 'all');
}

async function search(point: SearchableGrammarPoint) {
  const gate = access.gateFor(grammarComboKey([point.searchSlug], []));
  if (gate === 'locked-sign-in') return openLoginModal('grammar_combo');
  if (gate === 'locked-patreon') {
    await access.refresh();
    if (access.gateFor(grammarComboKey([point.searchSlug], [])) === 'locked-patreon') {
      return navigateTo(localePath('/plus'));
    }
  }
  return navigateTo({ path: localePath('/search'), query: { media: props.publicId, grammar: point.name } });
}
</script>

<template>
  <section data-testid="media-grammar-tab" class="mt-4 min-w-0">
    <p v-if="failed" class="rounded-xl border border-hairline bg-card-background p-4 text-sm text-ink-muted">
      {{ t('searchFilters.grammarUnavailable') }}
      <button type="button" class="ms-2 font-medium text-ink hover:underline" @click="retry">
        {{ t('episodePrep.retry') }}
      </button>
    </p>
    <p
      v-else-if="!points.length"
      role="status"
      class="rounded-xl border border-hairline bg-card-background p-6 text-center text-sm text-ink-muted"
    >
      {{ t(data && catalog.loaded.value ? 'searchFilters.grammarNoMatches' : 'searchRecents.loading') }}
    </p>
    <template v-else>
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <fieldset class="flex flex-wrap items-center gap-1.5 border-0 p-0" :aria-label="t('grammar.levels')">
          <button
            type="button"
            :aria-pressed="!selected"
            class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors"
            :class="
              !selected
                ? 'border-ink-muted/40 bg-surface-lift font-semibold text-ink'
                : 'border-hairline bg-card-background text-ink-muted hover:text-ink'
            "
            @click="choose(null)"
          >
            <span>{{ t('searchFilters.grammarLevelAll') }}</span>
            <span class="text-[11px] text-ink-faint">{{ formatNumber(points.length) }}</span>
          </button>
          <button
            v-for="level in levels"
            :key="level"
            type="button"
            :aria-pressed="selected === level"
            class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors"
            :class="
              selected === level
                ? 'border-ink-muted/40 bg-surface-lift font-semibold text-ink'
                : 'border-hairline bg-card-background text-ink-muted hover:text-ink'
            "
            @click="choose(level)"
          >
            <span>{{ levelLabel(level) }}</span>
            <span class="text-[11px] text-ink-faint">{{ formatNumber(pointCountsByLevel[level]) }}</span>
          </button>
        </fieldset>

        <input
          v-model="term"
          type="search"
          :aria-label="t('mediaGrammar.find')"
          :placeholder="t('mediaGrammar.find')"
          class="w-full rounded-lg border border-hairline bg-card-background px-3 py-1.5 text-sm text-ink placeholder:text-ink-faint focus:border-open focus:outline-none sm:w-60"
        />
      </div>

      <div
        v-if="isPlusGated"
        :style="{ '--op': OPERATOR_HUES.grammar }"
        data-testid="media-grammar-plus-hint"
        class="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-card-background px-4 py-2.5 text-xs text-ink-muted"
      >
        <span class="inline-flex items-center gap-1.5">
          <UiBaseIcon :path="mdiCreation" size="13" w="w-3.5" h="h-3.5" class="shrink-0 text-[color-mix(in_srgb,var(--op)_55%,var(--ink))]" />
          <span>{{ t('mediaGrammar.plusHint') }}</span>
        </span>
        <NuxtLink
          :to="localePath('/plus')"
          class="inline-flex h-7 items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--op)_18%,transparent)] px-2.5 text-xs font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))] transition-colors hover:bg-[color-mix(in_srgb,var(--op)_28%,transparent)]"
        >
          {{ t('episodePlan.upgrade') }}
        </NuxtLink>
      </div>

      <p v-if="!visible.length" class="py-8 text-center text-sm text-ink-muted">
        {{ t('searchFilters.grammarNoMatches') }}
      </p>

      <ol v-else class="media-grammar-grid">
        <li v-for="point in visible" :key="point.searchSlug" class="min-w-0">
          <button
            type="button"
            :data-grammar="point.searchSlug"
            :title="point.meaning"
            class="media-grammar-card group flex h-full w-full flex-col justify-between gap-1.5 rounded-xl border border-hairline bg-card-background px-3.5 py-3 text-start transition-colors hover:border-ink-muted/50 hover:bg-surface-lift"
            @click="search(point)"
          >
            <div class="flex w-full items-baseline justify-between gap-2">
              <span lang="ja" class="min-w-0 text-[18px] font-semibold leading-snug text-ink">
                {{ point.pattern }}
              </span>
              <span class="shrink-0 text-[11px] font-medium text-ink-muted">
                {{ levelLabel(point.level) }}
              </span>
            </div>
            <div class="flex w-full items-baseline justify-between gap-2">
              <span class="min-w-0 flex-1 truncate text-[13px] text-ink-muted">
                {{ point.meaning }}
              </span>
              <span class="shrink-0 text-[11px] tabular-nums text-ink-faint">
                {{ formatNumber(point.sentences) }} {{ t('tokenTooltip.kanjiSentenceCount', point.sentences) }}
              </span>
            </div>
          </button>
        </li>
      </ol>
    </template>
  </section>
</template>

<style scoped>
.media-grammar-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
}

.media-grammar-card:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

@media (max-width: 640px) {
  .media-grammar-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
