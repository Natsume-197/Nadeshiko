<script setup lang="ts">
import {
  mdiArrowLeft,
  mdiCheck,
  mdiChevronDown,
  mdiClose,
  mdiHelpCircleOutline,
  mdiKeyboardReturn,
  mdiMagnify,
} from '@mdi/js';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import { MAX_GRAMMAR_FILTERS } from '~/utils/routes';
import {
  filterOptionId,
  grammarOptionId,
  OPERATOR_HUES,
  operatorLabel,
  SEARCH_COMMAND_LISTBOX_ID,
  type SearchFilterOption,
  type SearchOperatorKind,
} from '~/utils/searchPopover';
import { RECENTS_LISTBOX_ID, recentOptionId, type RecentSearch } from '~/utils/searchRecents';

/**
 * The search bar's menu, merged visually beneath `InputSegment.vue`. It follows what is being typed:
 * - `main`: the typed keys as pills (`exact:`, `contains:`, `exclude:`, `grammar:`), narrowed to the ones a half-typed
 *   key matches, with recent searches underneath.
 * - `value`: a `key:` is being typed; says what to type and what Enter will make of it.
 * - `grammar`: a `grammar:` is being typed; the searchable points its value narrows to, to pick up to
 *   `MAX_GRAMMAR_FILTERS` of (AND).
 */
const props = defineProps<{
  mode: 'main' | 'value' | 'grammar';
  filterOptions: SearchFilterOption[];
  recents: RecentSearch[];
  /** Each recent's words and filters, read from its stored text (`searchTextToState`), in the same order. */
  recentRows?: Array<{
    plain: string;
    chips: Array<{ kind: SearchOperatorKind; negated: boolean; label: string }>;
  }>;
  showRecentsSection: boolean;
  grammarPoints: SearchableGrammarPoint[];
  grammarLoading?: boolean;
  grammarFailed?: boolean;
  selectedGrammarSlugs: readonly string[];
  /** A `-grammar:` is being typed: the points picked are ruled out, and the selection shown is the ruled-out one. */
  grammarNegated?: boolean;
  /** The `key:value` being typed in `value` mode, its value as the chip will hold it. */
  valueHint?: { kind: Exclude<SearchOperatorKind, 'grammar'>; value: string } | null;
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
  'exit-grammar': [];
  'insert-example': [text: string];
  'apply-value': [];
  activate: [optionId: string];
  deactivate: [];
}>();

const { t } = useI18n();
const localePath = useLocalePath();

const selectedSet = computed(() => new Set(props.selectedGrammarSlugs));
const grammarAtLimit = computed(() => props.selectedGrammarSlugs.length >= MAX_GRAMMAR_FILTERS);

const isSelectedGrammar = (point: SearchableGrammarPoint): boolean =>
  selectedSet.value.has(point.searchSlug) || selectedSet.value.has(point.slug);

const isGrammarDisabled = (point: SearchableGrammarPoint): boolean =>
  !isSelectedGrammar(point) && grammarAtLimit.value;

const FILTER_TITLES: Record<SearchOperatorKind, string> = {
  exact: 'searchFilters.exactTitle',
  contains: 'searchFilters.containsTitle',
  exclude: 'searchFilters.excludeTitle',
  grammar: 'searchFilters.grammarTitle',
};

function filterSubtitle(option: SearchFilterOption): string {
  switch (option.kind) {
    case 'exact':
      if (!option.enabled) return t('searchFilters.exactDisabledWithContains');
      return option.active ? t('searchFilters.exactActiveHint') : t('searchFilters.exactHint');
    case 'contains':
      return option.active ? t('searchFilters.containsActiveHint') : t('searchFilters.containsHint');
    case 'exclude':
      return option.enabled ? t('searchFilters.excludeHint') : t('searchFilters.excludeDisabledHint');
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

/** One example per key, written out so the guide shows the syntax and a click tries it. */
const SYNTAX_EXAMPLES = [
  { text: 'exact:食べる', description: 'searchFilters.exampleExact' },
  { text: 'contains:糊', description: 'searchFilters.exampleContains' },
  { text: 'exclude:車', description: 'searchFilters.exampleExclude' },
  { text: 'grammar:n5', description: 'searchFilters.exampleGrammar' },
  { text: '-grammar:から', description: 'searchFilters.exampleNotGrammar' },
] as const;

const showSyntax = ref(false);

const VALUE_PROMPTS: Record<Exclude<SearchOperatorKind, 'grammar'>, string> = {
  exact: 'searchFilters.typeValueExact',
  contains: 'searchFilters.typeValueContains',
  exclude: 'searchFilters.typeValueExclude',
};
</script>

<template>
  <!-- -mt-px hides the shared border; square top corners merge menu and bar. -->
  <!-- biome-ignore lint/a11y/noStaticElementInteractions: keeps focus inside the search combobox -->
  <div
    class="absolute inset-x-0 top-full z-40 -mt-px overflow-hidden rounded-b-lg border border-t-0 bg-input-background shadow-[0_20px_24px_-8px_rgba(0,0,0,0.6)] transition-colors duration-200 ease-out motion-reduce:transition-none"
    :class="accented ? 'border-open' : 'border-hairline'"
    data-testid="search-command-menu"
    @mousedown.prevent
  >
    <!-- VALUE: a key is typed, its value is being typed -->
    <div
      v-if="mode === 'value' && valueHint"
      class="flex items-center gap-3 px-4 py-3 text-sm"
      data-testid="search-value-hint"
    >
      <SearchOperatorPill v-if="!valueHint.value" :kind="valueHint.kind" />
      <span v-if="!valueHint.value" class="text-ink-muted">{{ t(VALUE_PROMPTS[valueHint.kind]) }}</span>
      <!--
        A button as well as a hint: on a phone there is no Tab, and Android keyboards send most keys as the IME's 229,
        so tapping the chip-to-be is the way to add it there.
      -->
      <button
        v-else
        type="button"
        data-testid="search-value-apply"
        class="-mx-2 flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1 text-left transition-colors hover:bg-surface-hover"
        @click="emit('apply-value')"
      >
        <!-- The chip Enter will add, as it will look in the bar. -->
        <span
          class="inline-flex min-w-0 items-center gap-1 rounded-md bg-lift-strong px-2 py-0.5 leading-6"
          :style="{ '--op': OPERATOR_HUES[valueHint.kind] }"
          data-testid="search-value-preview"
        >
          <span class="shrink-0 font-semibold text-[color-mix(in_srgb,var(--op)_70%,var(--ink))]">{{ valueHint.kind }}:</span>
          <span class="truncate text-ink" lang="ja">{{ valueHint.value }}</span>
        </span>
        <span class="ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs text-ink-muted">
          <kbd
            class="hidden items-center gap-1 rounded border border-hairline bg-control px-1.5 py-0.5 text-[11px] text-ink-muted md:inline-flex"
          >
            <UiBaseIcon :path="mdiKeyboardReturn" w="w-3" h="h-3" size="12" />
            Enter
          </kbd>
          {{ t('searchFilters.applyHint') }}
        </span>
      </button>
    </div>

    <!-- GRAMMAR: `grammar:` is typed, its value narrows the points -->
    <div v-else-if="mode === 'grammar'" data-testid="search-grammar-submenu">
      <div class="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2">
        <button
          type="button"
          data-testid="search-grammar-back"
          class="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
          :aria-label="t('searchFilters.grammarBack')"
          @click="emit('exit-grammar')"
        >
          <UiBaseIcon :path="mdiArrowLeft" w="w-4" h="h-4" size="16" />
          <SearchOperatorPill kind="grammar" :negated="grammarNegated" />
        </button>
        <span class="truncate text-xs text-ink-faint">
          {{ grammarNegated ? t('searchFilters.grammarExcludeHint') : t('searchFilters.grammarTypeHint') }}
        </span>
        <span class="shrink-0 text-xs text-ink-faint">{{ selectedGrammarSlugs.length }}/{{ MAX_GRAMMAR_FILTERS }}</span>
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
      <div
        v-else
        :id="SEARCH_COMMAND_LISTBOX_ID"
        role="listbox"
        :aria-label="t('searchFilters.grammarTitle')"
        class="max-h-72 overflow-y-auto py-1"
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

    <!-- MAIN: the keys, then history -->
    <div v-else>
      <div class="px-4 pb-1 pt-2.5">
        <span class="text-xs font-medium uppercase tracking-wide text-ink-faint">
          {{ t('searchFilters.title') }}
        </span>
      </div>

      <div :id="SEARCH_COMMAND_LISTBOX_ID" role="listbox" :aria-label="t('searchFilters.title')" class="pb-1.5">
        <!-- biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: option driven by aria-activedescendant -->
        <div
          v-for="option in filterOptions"
          :id="filterOptionId(option.kind)"
          :key="option.kind"
          role="option"
          :aria-selected="activeOptionId === filterOptionId(option.kind)"
          :aria-disabled="!option.enabled || undefined"
          :data-testid="`search-filter-option-${option.kind}`"
          class="flex items-center gap-3 px-4 py-1.5 text-sm transition-colors"
          :class="[
            option.enabled ? 'cursor-pointer' : 'cursor-not-allowed opacity-45',
            activeOptionId === filterOptionId(option.kind) && option.enabled ? 'bg-surface-hover' : '',
          ]"
          @click="option.enabled && emit('select-filter', option.kind)"
          @mouseenter="option.enabled && emit('activate', filterOptionId(option.kind))"
          @mouseleave="emit('deactivate')"
        >
          <SearchOperatorPill :kind="option.kind" class="shrink-0" />
          <span class="shrink-0 font-medium text-ink">{{ t(FILTER_TITLES[option.kind]) }}</span>
          <span class="min-w-0 truncate text-xs text-ink-muted">{{ filterSubtitle(option) }}</span>
          <span
            v-if="option.active"
            class="ml-auto shrink-0 rounded-full bg-lift-strong px-2 py-0.5 text-[11px] font-medium text-ink-muted"
          >
            {{ t('searchFilters.activeBadge') }}
          </span>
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
            :class="activeOptionId === recentOptionId(index) ? 'bg-surface-hover text-ink' : 'text-ink-muted'"
            @click="emit('select-recent', index)"
            @mouseenter="emit('activate', recentOptionId(index))"
            @mouseleave="emit('deactivate')"
          >
            <UiBaseIcon :path="mdiMagnify" w="w-4" h="h-4" size="16" class="shrink-0 text-ink-faint" />
            <span class="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <span v-if="recentRows?.[index]?.plain ?? item.query" class="truncate">
                {{ recentRows?.[index]?.plain ?? item.query }}
              </span>
              <!-- The filters it ran with, as the chips they come back as. -->
              <span
                v-for="(chip, chipIndex) in recentRows?.[index]?.chips ?? []"
                :key="chipIndex"
                data-testid="search-recents-chip"
                class="inline-flex max-w-[10rem] shrink-0 items-center gap-1 rounded bg-lift-strong px-1.5 text-xs leading-5"
                :style="{ '--op': OPERATOR_HUES[chip.negated ? 'exclude' : chip.kind] }"
              >
                <span class="shrink-0 font-semibold text-[color-mix(in_srgb,var(--op)_70%,var(--ink))]">
                  {{ operatorLabel(chip.kind, chip.negated) }}:
                </span>
                <span class="truncate text-ink" :class="chip.negated ? 'line-through' : ''" lang="ja">
                  {{ chip.label }}
                </span>
              </span>
            </span>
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

      <!-- Syntax guide: every key with an example to try, and the keys that build and edit chips. -->
      <div class="border-t border-hairline">
        <button
          type="button"
          data-testid="search-syntax-toggle"
          class="flex w-full items-center gap-2 px-4 py-2 text-xs text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
          :aria-expanded="showSyntax"
          aria-controls="search-syntax-guide"
          @click="showSyntax = !showSyntax"
        >
          <UiBaseIcon :path="mdiHelpCircleOutline" w="w-4" h="h-4" size="16" class="shrink-0" />
          <span>{{ t('searchFilters.syntaxToggle') }}</span>
          <UiBaseIcon
            :path="mdiChevronDown"
            w="w-4"
            h="h-4"
            size="16"
            class="ml-auto shrink-0 transition-transform motion-reduce:transition-none"
            :class="showSyntax ? 'rotate-180' : ''"
          />
        </button>
        <div v-if="showSyntax" id="search-syntax-guide" data-testid="search-syntax-guide" class="px-4 pb-3">
          <ul class="space-y-1">
            <li v-for="example in SYNTAX_EXAMPLES" :key="example.text">
              <button
                type="button"
                data-testid="search-syntax-example"
                class="flex w-full items-center gap-3 rounded-md px-2 py-1 text-left text-sm transition-colors hover:bg-surface-hover"
                @click="emit('insert-example', example.text)"
              >
                <code class="shrink-0 font-mono text-xs text-ink" lang="ja">{{ example.text }}</code>
                <span class="truncate text-xs text-ink-muted">{{ t(example.description) }}</span>
              </button>
            </li>
          </ul>
          <p class="mt-2 px-2 text-[11px] leading-4 text-ink-faint">{{ t('searchFilters.syntaxKeys') }}</p>
        </div>
      </div>
    </div>
  </div>
</template>
