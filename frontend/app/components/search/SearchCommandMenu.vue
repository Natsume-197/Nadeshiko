<script setup lang="ts">
import {
  mdiArrowLeft,
  mdiBookOpenVariantOutline,
  mdiCheck,
  mdiChevronRight,
  mdiClose,
  mdiFormatQuoteClose,
  mdiMagnify,
  mdiMinusCircleOutline,
  mdiTextSearchVariant,
} from '@mdi/js';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import {
  filterOptionId,
  grammarOptionId,
  SEARCH_COMMAND_LISTBOX_ID,
  type SearchFilterOption,
  type SearchOperatorKind,
} from '~/utils/searchPopover';
import { MAX_GRAMMAR_FILTERS } from '~/utils/routes';
import { RECENTS_LISTBOX_ID, recentOptionId, type RecentSearch } from '~/utils/searchRecents';

/**
 * Discord-style search popover merged visually beneath `InputSegment.vue`:
 * - Main view: contextual Filters (`exact`, `contains`, `exclude`, `grammar`) on top, Recent searches underneath.
 * - Grammar submenu: filterable list of searchable grammar points (pattern, romaji/slug, meaning, or JLPT level
 *   like `N5`) supporting multi-select AND combinations up to `MAX_GRAMMAR_FILTERS`.
 */
const props = defineProps<{
  mode: 'main' | 'grammar';
  /** Contextual filter options (always 4 in main view). */
  filterOptions: SearchFilterOption[];
  /** Filtered recent searches; hidden while typing an operator prefix or inside the grammar submenu. */
  recents: RecentSearch[];
  showRecentsSection: boolean;
  /** Grammar submenu state. */
  grammarPoints: SearchableGrammarPoint[];
  grammarLoading?: boolean;
  grammarFailed?: boolean;
  selectedGrammarSlugs: readonly string[];
  grammarFilter: string;
  /** True when the grammar submenu was opened by typing `grammar:...` in the main box (hide redundant inline input). */
  grammarTypedInMain?: boolean;
  /** Active option id across whichever section is visible, or `null` when Enter belongs to typed input. */
  activeOptionId: string | null;
  recentsLoading?: boolean;
  recentsClearing?: boolean;
  showSeeAll?: boolean;
  accented?: boolean;
}>();

const emit = defineEmits<{
  'select-filter': [kind: SearchOperatorKind];
  'select-recent': [index: number];
  'forget-recent': [index: number];
  'clear-recents': [];
  'toggle-grammar': [point: SearchableGrammarPoint];
  'update:grammarFilter': [value: string];
  'exit-grammar': [];
  activate: [optionId: string];
  deactivate: [];
}>();

const { t } = useI18n();
const localePath = useLocalePath();

const grammarInputRef = ref<HTMLInputElement | null>(null);

watch(
  () => [props.mode, props.grammarTypedInMain] as const,
  async ([mode, typedInMain]) => {
    if (mode === 'grammar' && !typedInMain) {
      await nextTick();
      grammarInputRef.value?.focus();
    }
  },
  { immediate: true },
);

const FILTER_ICONS: Record<SearchOperatorKind, string> = {
  exact: mdiFormatQuoteClose,
  contains: mdiTextSearchVariant,
  exclude: mdiMinusCircleOutline,
  grammar: mdiBookOpenVariantOutline,
};

const FILTER_SYNTAX_HINTS: Record<SearchOperatorKind, string> = {
  exact: '"…"',
  contains: '*…*',
  exclude: '-…',
  grammar: 'grammar:',
};

const selectedSet = computed(() => new Set(props.selectedGrammarSlugs));
const grammarAtLimit = computed(() => props.selectedGrammarSlugs.length >= MAX_GRAMMAR_FILTERS);

const isSelectedGrammar = (point: SearchableGrammarPoint): boolean =>
  selectedSet.value.has(point.searchSlug) || selectedSet.value.has(point.slug);

const isGrammarDisabled = (point: SearchableGrammarPoint): boolean =>
  !isSelectedGrammar(point) && grammarAtLimit.value;

function filterTitle(option: SearchFilterOption): string {
  switch (option.kind) {
    case 'exact':
      return option.active ? t('searchFilters.exactActiveTitle') : t('searchFilters.exactTitle');
    case 'contains':
      return option.active ? t('searchFilters.containsActiveTitle') : t('searchFilters.containsTitle');
    case 'exclude':
      return t('searchFilters.excludeTitle');
    case 'grammar':
      return t('searchFilters.grammarTitle');
  }
}

function filterSubtitle(option: SearchFilterOption): string {
  switch (option.kind) {
    case 'exact':
      if (!option.enabled) return t('searchFilters.exactDisabledWithContains');
      if (option.preview) return t('searchFilters.previewAction', { preview: option.preview });
      return t('searchFilters.exactHint');
    case 'contains':
      if (option.active) return t('searchFilters.containsActiveHint');
      if (option.preview) return t('searchFilters.containsPreview', { query: option.preview });
      return t('searchFilters.containsHint');
    case 'exclude':
      if (!option.enabled) return t('searchFilters.excludeDisabledHint');
      if (option.preview) return t('searchFilters.previewAction', { preview: option.preview });
      return t('searchFilters.excludeHint');
    case 'grammar':
      if (props.selectedGrammarSlugs.length > 0) {
        return t('searchFilters.grammarSelectedCount', {
          count: props.selectedGrammarSlugs.length,
          max: MAX_GRAMMAR_FILTERS,
        });
      }
      return t('searchFilters.grammarHint');
  }
}

function onGrammarFilterKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('exit-grammar');
  }
}
</script>

<template>
  <!-- -mt-px hides the shared border; square top corners merge menu and bar. -->
  <!-- biome-ignore lint/a11y/noStaticElementInteractions: keeps focus inside the search combobox unless interacting with the grammar filter box -->
  <div
    class="absolute inset-x-0 top-full z-40 -mt-px overflow-hidden rounded-b-lg border border-t-0 bg-input-background shadow-[0_20px_24px_-8px_rgba(0,0,0,0.6)] transition-colors duration-200 ease-out motion-reduce:transition-none"
    :class="accented ? 'border-open' : 'border-hairline'"
    data-testid="search-command-menu"
  >
    <!-- GRAMMAR SUBMENU -->
    <div v-if="mode === 'grammar'" data-testid="search-grammar-submenu">
      <!-- biome-ignore lint/a11y/noStaticElementInteractions: keeps focus in the combobox -->
      <div class="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2" @mousedown.prevent>
        <button
          type="button"
          data-testid="search-grammar-back"
          class="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
          @click="emit('exit-grammar')"
        >
          <UiBaseIcon :path="mdiArrowLeft" w="w-4" h="h-4" size="16" />
          <span>{{ t('searchFilters.grammarTitle') }}</span>
        </button>
        <span class="text-xs text-ink-faint">
          {{ selectedGrammarSlugs.length }}/{{ MAX_GRAMMAR_FILTERS }}
        </span>
      </div>

      <div v-if="!grammarTypedInMain" class="border-b border-hairline px-3 py-2">
        <div class="relative flex items-center">
          <UiBaseIcon
            :path="mdiMagnify"
            w="w-4"
            h="h-4"
            size="16"
            class="pointer-events-none absolute left-2.5 text-ink-faint"
          />
          <input
            ref="grammarInputRef"
            type="text"
            data-testid="search-grammar-filter-input"
            :value="grammarFilter"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            class="w-full rounded-md border border-hairline bg-control py-1.5 pl-8 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-open focus:outline-none"
            :placeholder="t('searchFilters.grammarSearchPlaceholder')"
            @input="emit('update:grammarFilter', ($event.target as HTMLInputElement).value)"
            @keydown="onGrammarFilterKeydown"
          />
        </div>
      </div>

      <p v-if="grammarLoading" class="px-4 py-3 text-xs text-ink-faint" data-testid="search-grammar-loading">
        {{ t('searchRecents.loading') }}
      </p>
      <p v-else-if="grammarFailed" class="px-4 py-3 text-xs text-ink-faint" data-testid="search-grammar-error">
        {{ t('searchFilters.grammarUnavailable') }}
      </p>
      <p
        v-else-if="grammarPoints.length === 0"
        class="px-4 py-3 text-xs text-ink-faint"
        data-testid="search-grammar-empty"
      >
        {{ t('searchFilters.grammarNoMatches') }}
      </p>
      <!-- biome-ignore lint/a11y/noStaticElementInteractions: keeps focus in the combobox -->
      <div
        v-else
        :id="SEARCH_COMMAND_LISTBOX_ID"
        role="listbox"
        :aria-label="t('searchFilters.grammarTitle')"
        class="max-h-72 overflow-y-auto py-1"
        @mousedown.prevent
      >
        <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: option driven by aria-activedescendant -->
        <div
          v-for="point in grammarPoints"
          :id="grammarOptionId(point.slug)"
          :key="point.slug"
          role="option"
          :aria-selected="isSelectedGrammar(point)"
          :aria-disabled="isGrammarDisabled(point) || undefined"
          data-testid="search-grammar-item"
          :data-slug="point.searchSlug"
          class="flex items-center gap-3 px-4 py-2 text-sm transition-colors"
          :class="[
            isGrammarDisabled(point) ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
            activeOptionId === grammarOptionId(point.slug) && !isGrammarDisabled(point)
              ? 'bg-surface-hover text-ink'
              : 'text-ink',
          ]"
          @click="!isGrammarDisabled(point) && emit('toggle-grammar', point)"
          @mouseenter="!isGrammarDisabled(point) && emit('activate', grammarOptionId(point.slug))"
          @mouseleave="emit('deactivate')"
        >
          <span
            class="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
            :class="
              isSelectedGrammar(point)
                ? 'border-accent bg-accent text-white'
                : 'border-hairline bg-transparent text-transparent'
            "
            aria-hidden="true"
          >
            <UiBaseIcon :path="mdiCheck" w="w-3" h="h-3" size="12" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate font-medium text-ink" lang="ja">{{ point.pattern }}</span>
              <span
                class="shrink-0 rounded border border-hairline bg-lift-strong px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted"
              >
                {{ point.level }}
              </span>
            </div>
            <p v-if="point.meaning" class="truncate text-xs text-ink-muted">{{ point.meaning }}</p>
          </div>
        </div>
      </div>
    </div>

    <!-- MAIN VIEW: FILTERS + HISTORY -->
    <!-- biome-ignore lint/a11y/noStaticElementInteractions: keeps focus in the combobox -->
    <div v-else @mousedown.prevent>
      <!-- Filters header -->
      <div class="px-4 pb-1 pt-2.5">
        <span class="text-xs font-medium uppercase tracking-wide text-ink-faint">
          {{ t('searchFilters.title') }}
        </span>
      </div>

      <div
        :id="SEARCH_COMMAND_LISTBOX_ID"
        role="listbox"
        :aria-label="t('searchFilters.title')"
        class="pb-1.5"
      >
        <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: option driven by aria-activedescendant -->
        <div
          v-for="option in filterOptions"
          :id="filterOptionId(option.kind)"
          :key="option.kind"
          role="option"
          :aria-selected="activeOptionId === filterOptionId(option.kind)"
          :aria-disabled="!option.enabled || undefined"
          :data-testid="`search-filter-option-${option.kind}`"
          class="flex items-center gap-3 px-4 py-2 text-sm transition-colors"
          :class="[
            option.enabled ? 'cursor-pointer' : 'cursor-not-allowed opacity-45',
            activeOptionId === filterOptionId(option.kind) && option.enabled
              ? 'bg-surface-hover text-ink'
              : 'text-ink',
          ]"
          @click="option.enabled && emit('select-filter', option.kind)"
          @mouseenter="option.enabled && emit('activate', filterOptionId(option.kind))"
          @mouseleave="emit('deactivate')"
        >
          <span
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-hairline bg-control text-ink-muted"
            aria-hidden="true"
          >
            <UiBaseIcon :path="FILTER_ICONS[option.kind]" w="w-4" h="h-4" size="18" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="truncate font-medium text-ink">{{ filterTitle(option) }}</span>
              <span
                v-if="option.active"
                class="shrink-0 rounded-full bg-lift-strong px-2 py-0.5 text-[11px] font-medium text-ink-muted"
              >
                {{ t('searchFilters.activeBadge') }}
              </span>
            </div>
            <div class="flex items-center gap-1.5 text-xs text-ink-muted">
              <code class="shrink-0 font-mono text-[11px] text-ink-faint">{{ FILTER_SYNTAX_HINTS[option.kind] }}</code>
              <span class="truncate">{{ filterSubtitle(option) }}</span>
            </div>
          </div>
          <UiBaseIcon
            v-if="option.kind === 'grammar'"
            :path="mdiChevronRight"
            w="w-4"
            h="h-4"
            size="18"
            class="shrink-0 text-ink-faint"
          />
        </div>
      </div>

      <!-- History section (existing SearchRecents experience) -->
      <div
        v-if="showRecentsSection && recents.length > 0"
        class="border-t border-hairline"
        data-testid="search-recents"
      >
        <div class="flex items-center justify-between gap-3 px-4 py-2">
          <span class="text-xs font-medium uppercase tracking-wide text-ink-faint">
            {{ t('searchRecents.title') }}
          </span>
          <div class="flex items-center gap-3">
            <NuxtLink
              v-if="showSeeAll"
              :to="localePath('/user/activity')"
              class="text-xs text-ink-muted hover:text-ink hover:underline"
            >
              {{ t('searchRecents.seeAll') }}
            </NuxtLink>
            <button
              type="button"
              data-testid="search-recents-clear"
              class="text-xs text-ink-muted hover:text-ink hover:underline disabled:opacity-50"
              :disabled="recentsClearing"
              @click="emit('clear-recents')"
            >
              {{ recentsClearing ? t('searchRecents.clearing') : t('searchRecents.clear') }}
            </button>
          </div>
        </div>

        <div :id="RECENTS_LISTBOX_ID" role="listbox" :aria-label="t('searchRecents.title')">
          <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: option driven by aria-activedescendant -->
          <div
            v-for="(item, index) in recents"
            :id="recentOptionId(index)"
            :key="`${item.query}\u0000${item.media?.publicId ?? ''}`"
            role="option"
            :aria-selected="activeOptionId === recentOptionId(index)"
            data-testid="search-recents-item"
            class="group flex cursor-pointer items-center gap-3 px-4 py-2 text-sm"
            :class="
              activeOptionId === recentOptionId(index)
                ? 'bg-surface-hover text-ink'
                : 'text-ink-muted'
            "
            @click="emit('select-recent', index)"
            @mouseenter="emit('activate', recentOptionId(index))"
            @mouseleave="emit('deactivate')"
          >
            <UiBaseIcon :path="mdiMagnify" w="w-4" h="h-4" size="16" class="shrink-0 text-ink-faint" />
            <span class="truncate">{{ item.query }}</span>
            <span
              v-if="item.media"
              data-testid="search-recents-media"
              class="inline-flex max-w-[12rem] flex-shrink-0 items-center truncate rounded-full border border-hairline bg-lift-strong px-2.5 py-0.5 text-xs font-medium text-ink-muted"
            >
              {{ item.media.name || t('searchRecents.inOneTitle') }}
            </span>
            <button
              type="button"
              data-testid="search-recents-forget"
              class="ml-auto flex-shrink-0 rounded p-1 text-ink-faint opacity-0 transition-opacity hover:text-ink focus:opacity-100 group-hover:opacity-100"
              :aria-label="t('searchRecents.forget', { query: item.query })"
              :title="t('searchRecents.forget', { query: item.query })"
              @click.stop="emit('forget-recent', index)"
            >
              <UiBaseIcon :path="mdiClose" w="w-4" h="h-4" size="16" />
            </button>
          </div>
        </div>

        <p v-if="recentsLoading" class="px-4 pb-2 text-xs text-ink-faint">
          {{ t('searchRecents.loading') }}
        </p>
      </div>
    </div>
  </div>
</template>
