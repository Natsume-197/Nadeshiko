<script setup lang="ts">
import { mdiClose, mdiMagnify, mdiTextSearch } from '@mdi/js';
import type { SearchableGrammarPoint } from '~/utils/grammar';
import {
  decodeSearchQuery,
  MAX_GRAMMAR_FILTERS,
  normalizeSearchQuery,
  parseGrammarParam,
  readMatchMode,
  serializeGrammarParam,
  splitLocalePrefix,
} from '~/utils/routes';
import {
  applyExactToQuery,
  applyExcludeToQuery,
  buildFilterOptions,
  detectTypedOperator,
  extractGrammarTypedPrefix,
  filterGrammarCatalog,
  filterOptionId,
  grammarOptionId,
  SEARCH_COMMAND_LISTBOX_ID,
  unwrapExact,
  type SearchOperatorKind,
} from '~/utils/searchPopover';
import { RECENTS_LISTBOX_ID, recentOptionId } from '~/utils/searchRecents';

const props = withDefaults(
  defineProps<{
    /**
     * The title this page is already scoped to, when the ROUTE carries that
     * scope rather than `?media=` -- i.e. on `/media/<slug>`.
     *
     * Searching from inside a title has always stayed inside it, because the
     * scope was a query parameter the search target simply carried over. On a
     * media page there is no such parameter to carry, so without this a search
     * from a title page would silently widen to the whole corpus.
     */
    scopeMediaId?: string | null;
  }>(),
  {
    scopeMediaId: null,
  },
);

const localePath = useLocalePath();
const router = useRouter();
const { t } = useI18n();

/** Vue Router currentRoute updates on confirmed navigation; Nuxt useRoute waits for the incoming page to
 * render, leaving the search bar on the old query while a remounted page suspends.
 */
const route = router.currentRoute;
const user = userStore();
const grammarCatalog = useSearchGrammarCatalog();

/**
 * The search the URL is on, from either shape the route can carry it in: the
 * `/search/:query` segment, or `?query=` on the pages that still use it.
 *
 * `decodeSearchQuery` and not a bare `decodeURIComponent`: the router hands the
 * param through raw, and a malformed escape (`%E8%AD`, `%C0%80`) throws a
 * `URIError` out of an unguarded decode -- here that would have been a throw
 * inside setup, which is a 500.
 */
const searchInUrl = computed(() => {
  const { params, query: queryParams } = route.value;
  return params.query ? decodeSearchQuery(String(params.query)) : String(queryParams.query || '');
});

const matchModeInUrl = computed(() => readMatchMode(route.value.query.match as string | null | undefined));
const grammarInUrl = computed(() => parseGrammarParam(route.value.query.grammar as string | string[] | null | undefined));
const isOnSearchPage = computed(() => splitLocalePrefix(route.value.path).localizedPath.startsWith('/search'));

/**
 * What the box shows. Seeded from the URL and re-seeded whenever it changes, so
 * a search that is in the address bar is always the search in the search bar --
 * typed, clicked off a token, restored from history or pasted in cold. It stays
 * a ref rather than the computed itself because the reader edits it between
 * navigations. The chips (`?match=contains`, `?grammar=`) follow the same rule.
 */
const query = ref(searchInUrl.value);
const matchMode = ref<'CONTAINS' | null>(matchModeInUrl.value);
const grammarSlugs = ref<string[]>([...grammarInUrl.value]);

watch(searchInUrl, (value) => {
  query.value = value;
});

watch(matchModeInUrl, (value) => {
  matchMode.value = value;
});

watch(
  grammarInUrl,
  (value) => {
    grammarSlugs.value = [...value];
    if (value.length > 0) void grammarCatalog.load();
  },
  { immediate: true },
);

const forceSearchCounter = useState('force-search-counter', () => 0);
const inputRef = ref<HTMLInputElement | null>(null);
const searchBarRef = ref<HTMLElement | null>(null);

const recents = useSearchRecents();
const isMenuOpen = ref(false);
const isGrammarSubmenuOpen = ref(false);
const grammarFilterText = ref('');
/** Active option id across filters/recents/grammar, or `null` while Enter belongs to what the reader typed. */
const activeOptionId = ref<string | null>(null);

const typedGrammar = computed(() => extractGrammarTypedPrefix(query.value));
const typedOperator = computed(() => detectTypedOperator(query.value));
const menuMode = computed<'main' | 'grammar'>(() =>
  isGrammarSubmenuOpen.value || typedGrammar.value.active ? 'grammar' : 'main',
);

const effectiveGrammarFilter = computed(() =>
  typedGrammar.value.active ? typedGrammar.value.filter : grammarFilterText.value,
);

const filterOptions = computed(() =>
  buildFilterOptions({
    query: query.value,
    matchMode: matchMode.value,
    grammarSlugs: grammarSlugs.value,
  }),
);

const showRecentsSection = computed(() => menuMode.value === 'main' && typedOperator.value === null);
const recentItems = computed(() => (isMenuOpen.value && showRecentsSection.value ? recents.narrow(query.value) : []));
const filteredGrammarPoints = computed(() =>
  menuMode.value === 'grammar' ? filterGrammarCatalog(grammarCatalog.points.value, effectiveGrammarFilter.value) : [],
);

const showMenu = computed(() => isMenuOpen.value);
/** The filter (or grammar) list, and the recents' own list while it is showing: the rows Arrow keys move through. */
const ariaControls = computed(() =>
  showRecentsSection.value && recentItems.value.length > 0
    ? `${SEARCH_COMMAND_LISTBOX_ID} ${RECENTS_LISTBOX_ID}`
    : SEARCH_COMMAND_LISTBOX_ID,
);
const hasActiveChips = computed(() => matchMode.value === 'CONTAINS' || grammarSlugs.value.length > 0);
const hasAnyContent = computed(() => Boolean(query.value) || hasActiveChips.value);

const selectedGrammarSet = computed(() => new Set(grammarSlugs.value));
const grammarAtLimit = computed(() => grammarSlugs.value.length >= MAX_GRAMMAR_FILTERS);

/** Flat ordered list of navigable option IDs for ArrowUp / ArrowDown in the current popover view. */
const navigableOptionIds = computed<string[]>(() => {
  if (!showMenu.value) return [];
  if (menuMode.value === 'grammar') {
    return filteredGrammarPoints.value
      .filter((point) => {
        const selected = selectedGrammarSet.value.has(point.searchSlug) || selectedGrammarSet.value.has(point.slug);
        return selected || !grammarAtLimit.value;
      })
      .map((point) => grammarOptionId(point.slug));
  }
  const enabledFilters = filterOptions.value.filter((opt) => opt.enabled).map((opt) => filterOptionId(opt.kind));
  const recentsIds = showRecentsSection.value ? recentItems.value.map((_, index) => recentOptionId(index)) : [];
  return [...enabledFilters, ...recentsIds];
});

/**
 * Whether the reader is actually in this window.
 *
 * The field keeps DOM focus while they are in another window or tab, so `:focus`
 * cannot express "nobody is here" and the bar would sit lit on a page the reader
 * has walked away from. This says it instead, and both halves of the card read
 * from it, so the accent leaves and returns as one surface.
 *
 * Defaults to focused rather than to `document.hasFocus()` so the server and the
 * first client render agree; the real answer arrives on mount.
 */
const isWindowFocused = ref(true);
onMounted(() => {
  isWindowFocused.value = document.hasFocus();
});

/**
 * Set when the reader leaves the window or tab with the box focused. Coming
 * back, the browser hands that focus back to the box and fires `focus` on it
 * again, which is the browser restoring where they were, not the reader asking
 * for the menu -- without this the menu sprang open on every return to the
 * tab. A menu that was already open when they left stays open regardless (see
 * `onClickOutside` below); this only stops a closed one from opening.
 *
 * Cleared a task after the window regains focus, so if focus went somewhere
 * else on the way back the flag cannot swallow a later, real focus.
 */
let restoringWindowFocus = false;

useEventListener(window, 'focus', () => {
  isWindowFocused.value = true;
  setTimeout(() => {
    restoringWindowFocus = false;
  }, 0);
});
useEventListener(window, 'blur', () => {
  isWindowFocused.value = false;
  restoringWindowFocus = document.activeElement === inputRef.value;
});

/**
 * The bar's half of the shared open border.
 *
 * Away, `!` is load-bearing: the input still matches `:focus`, and a plain
 * border utility loses to `border-hairline` on the same node. Here, the
 * lighter line is held for as long as the menu is standing whether or not the
 * field itself still has focus, since the two are one card. This is the 1px
 * border, not the offset focus ring.
 */
const barAccentClass = computed(() => {
  if (!isWindowFocused.value) return '!border-hairline';
  return showMenu.value ? '!border-open' : '';
});

/**
 * The box is focused programmatically below, and that focus is not the reader
 * asking for the menu: without this the menu would be open on arrival at
 * every page the bar renders on. Cleared on the next task as well as on use,
 * so a `focus()` on an already-focused input -- which fires no event -- cannot
 * leave it armed for the reader's next click.
 */
let ignoreNextFocus = false;

const openMenu = () => {
  if (isMenuOpen.value) return;
  isMenuOpen.value = true;
  activeOptionId.value = null;
  // Loaded on the first open rather than on mount: the bar renders on four
  // pages, and a reader who never opens the menu should cost no request.
  recents.load();
};

const closeMenu = () => {
  isMenuOpen.value = false;
  isGrammarSubmenuOpen.value = false;
  grammarFilterText.value = '';
  activeOptionId.value = null;
};

const openGrammarSubmenu = () => {
  isMenuOpen.value = true;
  isGrammarSubmenuOpen.value = true;
  grammarFilterText.value = '';
  activeOptionId.value = null;
  void grammarCatalog.load();
};

const exitGrammarSubmenu = () => {
  isGrammarSubmenuOpen.value = false;
  grammarFilterText.value = '';
  activeOptionId.value = null;
  if (typedGrammar.value.active) {
    query.value = typedGrammar.value.baseQuery;
  }
  nextTick(() => inputRef.value?.focus());
};

/** Return focus to the cleared input so the next keystroke edits it and opens the menu. */
const clearAll = () => {
  query.value = '';
  matchMode.value = null;
  grammarSlugs.value = [];
  isGrammarSubmenuOpen.value = false;
  grammarFilterText.value = '';
  inputRef.value?.focus();
};

onMounted(() => {
  const isMobile = /Android|webOS|iPhone|iPad|Opera Mini/i.test(navigator.userAgent);
  if (!isMobile) {
    ignoreNextFocus = true;
    inputRef.value?.focus({ preventScroll: true });
    setTimeout(() => {
      ignoreNextFocus = false;
    }, 0);
  }
});

// Only a press elsewhere in the page dismisses the menu. Leaving the window does
// not: you looked a word up in order to use it somewhere else, so the list has to
// still be there when you come back.
onClickOutside(searchBarRef, closeMenu);

watch(
  () => typedGrammar.value.active,
  (active) => {
    if (active) {
      openMenu();
      void grammarCatalog.load();
    }
  },
);

const grammarChipLabel = (slug: string): string => grammarCatalog.bySlug.value.get(slug)?.pattern ?? slug;

/**
 * Navigate to the search route carrying the current box text plus active chips (`?match=contains`, `?grammar=...`).
 * When `options.scope` is supplied (re-running a recent search), title scope, match mode, and grammar chips reset to
 * that recent's own scope.
 *
 * `scope` replaces whatever title the current URL is filtered to -- including
 * replacing it with nothing. A recent carries its own scope, so a general 食べる
 * clicked from inside a show has to leave that show, and one recorded inside a
 * show has to go back to it from anywhere. The episode goes with it either way:
 * it narrowed a search the reader had already decided on.
 */
const navigateSearchSentence = async (
  options: { scope?: string | null; resetChips?: boolean; queryOverride?: string } = {},
) => {
  const { query: _query, hideLangs: _, blurLangs: __, ...restOfQuery } = route.value.query;
  const rawTerm = options.queryOverride ?? (typedGrammar.value.active ? typedGrammar.value.baseQuery : query.value);
  // Curly double quotes fold to the straight form before the URL is built so an
  // exact-phrase search matches the same lines as if the reader had typed them
  // by hand. See `normalizeSearchQuery`.
  const term = normalizeSearchQuery(rawTerm?.trim());

  let nextQuery: Record<string, unknown> = { ...restOfQuery };
  if (options.scope !== undefined) {
    const { media: _m, mediaId: _mi, episode: _e, episodeId: _ei, ...unscoped } = nextQuery;
    nextQuery = options.scope ? { ...unscoped, media: options.scope } : unscoped;
  } else if (props.scopeMediaId && !restOfQuery.media && !restOfQuery.mediaId) {
    // Carry the page's own scope into the search URL, which is where the scope
    // has to live once the destination is `/search/<word>` rather than the title
    // page. Not applied when a recent search supplied its own (`options.scope`),
    // and not when the URL already names a title.
    nextQuery = { ...nextQuery, media: props.scopeMediaId };
  }

  if (options.resetChips) {
    delete nextQuery.match;
    delete nextQuery.grammar;
  } else {
    if (matchMode.value === 'CONTAINS') nextQuery.match = 'contains';
    else delete nextQuery.match;

    const grammarParam = serializeGrammarParam(grammarSlugs.value);
    if (grammarParam) nextQuery.grammar = grammarParam;
    else delete nextQuery.grammar;
  }

  const remaining = Object.keys(nextQuery).length > 0 ? (nextQuery as typeof restOfQuery) : undefined;

  const target = {
    path: term ? localePath(`/search/${encodeURIComponent(term)}`) : localePath('/search'),
    query: remaining,
  };

  // If already at the target URL, skip navigation and signal SearchContainer to re-fetch.
  if (router.resolve(target).fullPath === route.value.fullPath) {
    forceSearchCounter.value++;
    return;
  }

  await navigateTo(target);
};

/**
 * Re-runs a remembered search: the row's text becomes the query, and the row's
 * own scope becomes the filter, rather than whichever one the page is wearing.
 */
const runRecent = (index: number) => {
  const item = recentItems.value[index];
  if (!item) return;

  query.value = item.query;
  matchMode.value = null;
  grammarSlugs.value = [];
  closeMenu();
  navigateSearchSentence({ scope: item.media?.publicId ?? null, resetChips: true, queryOverride: item.query });
};

const handleSelectFilter = async (kind: SearchOperatorKind) => {
  if (kind === 'grammar') {
    openGrammarSubmenu();
    return;
  }

  if (kind === 'exact') {
    const result = applyExactToQuery(query.value);
    query.value = result.query;
    if (result.submit) {
      closeMenu();
      await navigateSearchSentence();
      return;
    }
    await nextTick();
    inputRef.value?.focus();
    inputRef.value?.setSelectionRange(result.cursor, result.cursor);
    return;
  }

  if (kind === 'contains') {
    const turningOn = matchMode.value !== 'CONTAINS';
    matchMode.value = turningOn ? 'CONTAINS' : null;
    if (turningOn) {
      query.value = unwrapExact(query.value);
    }
    if (query.value.trim() || isOnSearchPage.value) {
      closeMenu();
      await navigateSearchSentence();
      return;
    }
    closeMenu();
    await nextTick();
    inputRef.value?.focus();
    return;
  }

  if (kind === 'exclude') {
    const result = applyExcludeToQuery(query.value);
    query.value = result.query;
    activeOptionId.value = null;
    await nextTick();
    inputRef.value?.focus();
    inputRef.value?.setSelectionRange(result.cursor, result.cursor);
  }
};

const toggleGrammarPoint = async (point: SearchableGrammarPoint) => {
  const slug = point.searchSlug;
  const exists = grammarSlugs.value.includes(slug);
  if (exists) {
    grammarSlugs.value = grammarSlugs.value.filter((item) => item !== slug);
  } else if (grammarSlugs.value.length < MAX_GRAMMAR_FILTERS) {
    grammarSlugs.value = [...grammarSlugs.value, slug];
  } else {
    return;
  }

  if (typedGrammar.value.active) {
    query.value = typedGrammar.value.baseQuery;
  }

  if (isOnSearchPage.value) {
    closeMenu();
    await navigateSearchSentence();
    return;
  }

  isGrammarSubmenuOpen.value = false;
  grammarFilterText.value = '';
  activeOptionId.value = null;
  await nextTick();
  inputRef.value?.focus();
};

const removeContainsChip = async () => {
  matchMode.value = null;
  if (isOnSearchPage.value) {
    await navigateSearchSentence();
    return;
  }
  inputRef.value?.focus();
};

const removeGrammarChip = async (slug: string) => {
  grammarSlugs.value = grammarSlugs.value.filter((item) => item !== slug);
  if (isOnSearchPage.value) {
    await navigateSearchSentence();
    return;
  }
  inputRef.value?.focus();
};

/** Activate whichever option is currently highlighted with the keyboard. Returns true if handled. */
const activateCurrentOption = (): boolean => {
  const current = activeOptionId.value;
  if (!current) return false;

  if (menuMode.value === 'grammar') {
    const point = filteredGrammarPoints.value.find((item) => grammarOptionId(item.slug) === current);
    if (point) {
      void toggleGrammarPoint(point);
      return true;
    }
    return false;
  }

  const filter = filterOptions.value.find((opt) => opt.enabled && filterOptionId(opt.kind) === current);
  if (filter) {
    void handleSelectFilter(filter.kind);
    return true;
  }

  const recentIdx = recentItems.value.findIndex((_, index) => recentOptionId(index) === current);
  if (recentIdx >= 0) {
    runRecent(recentIdx);
    return true;
  }

  return false;
};

/**
 * Enter never picks an option unless the reader arrowed onto one: nothing is preselected, so Enter on a typed query
 * submits that query.
 */
const submitFromInput = () => {
  if (activateCurrentOption()) return;
  closeMenu();
  navigateSearchSentence();
};

const submitFromSearchButton = () => {
  closeMenu();
  navigateSearchSentence();
};

const forgetRecent = (index: number) => {
  const item = recentItems.value[index];
  if (!item) return;

  activeOptionId.value = null;
  recents.forget(item);
};

const clearRecents = async () => {
  await recents.clear();
  activeOptionId.value = null;
};

const onInputFocus = () => {
  if (ignoreNextFocus || restoringWindowFocus) {
    ignoreNextFocus = false;
    restoringWindowFocus = false;
    return;
  }
  openMenu();
};

const onInputKeydown = (event: KeyboardEvent) => {
  // A key the IME is still holding is not navigation: 229 is the legacy
  // spelling of "this went to the IME, not to you", as in `useEnterSubmit`.
  if (event.isComposing || event.keyCode === 229) return;

  if (event.key === 'Backspace' && !query.value && hasActiveChips.value) {
    event.preventDefault();
    const lastGrammar = grammarSlugs.value[grammarSlugs.value.length - 1];
    if (lastGrammar) {
      void removeGrammarChip(lastGrammar);
    } else if (matchMode.value === 'CONTAINS') {
      void removeContainsChip();
    }
    return;
  }

  if (event.key === 'Escape') {
    if (!isMenuOpen.value) return;
    event.preventDefault();
    if (menuMode.value === 'grammar') {
      exitGrammarSubmenu();
      return;
    }
    closeMenu();
    return;
  }

  if (event.key === 'Tab') {
    closeMenu();
    return;
  }

  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

  if (!isMenuOpen.value) {
    openMenu();
    return;
  }

  const ids = navigableOptionIds.value;
  if (ids.length === 0) return;

  // Otherwise the caret jumps to either end of the query being edited.
  event.preventDefault();

  const currentIdx = activeOptionId.value ? ids.indexOf(activeOptionId.value) : -1;
  if (event.key === 'ArrowDown') {
    activeOptionId.value = currentIdx >= ids.length - 1 ? null : (ids[currentIdx + 1] ?? null);
  } else {
    activeOptionId.value = currentIdx <= -1 ? (ids[ids.length - 1] ?? null) : (ids[currentIdx - 1] ?? null);
  }
};

// Enter submits, except when it is confirming an IME conversion -- see #399.
const enterSubmit = useEnterSubmit(submitFromInput);

/**
 * One merged handler set rather than `v-on` plus a second `@keydown`, so the
 * order the two see a key in is stated here instead of falling out of the
 * template: the menu's own keys are handled first, and `useEnterSubmit` still
 * owns Enter.
 */
const inputHandlers = {
  ...enterSubmit,
  focus: onInputFocus,
  keydown: (event: KeyboardEvent) => {
    onInputKeydown(event);
    enterSubmit.keydown(event);
  },
};

// A typed key changes what the menu is showing, so a row highlighted before it
// is no longer the row Enter would take.
watch(query, () => {
  activeOptionId.value = null;
});

watch(grammarFilterText, () => {
  activeOptionId.value = null;
});

const inputPlaceholder = computed(() => {
  if (grammarSlugs.value.length > 0 && !query.value) {
    return t('searchFilters.placeholderWithGrammar');
  }
  return t('common.searchAnything');
});

const showBatchModal = ref(false);
</script>
<template>
  <SearchModalBatch :open="showBatchModal" @close="showBatchModal = false" />

  <div class="yomitan-ignore">
    <div
      ref="searchBarRef"
      class="relative flex space-x-3 rounded-lg shadow-gray-100 dark:border-neutral-500"
    >
      <div class="relative flex-[1_0_0%]">
        <label for="sentence-search-input" class="block text-sm text-gray-700 font-medium dark:text-white"><span
            class="sr-only">{{ $t('common.searchAnything') }}</span></label>
        <!--
          Unified search box: active filter chips sit beside the real native `<input>` so the IME is never disturbed,
          and the box gives up its bottom corners while the command menu unfurls beneath it.
        -->
        <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: clicking box padding focuses the native input -->
        <div
          :class="[showMenu ? 'rounded-b-none' : '', barAccentClass]"
          class="flex min-h-[50px] w-full cursor-text flex-wrap items-center gap-1.5 rounded-lg border border-hairline bg-input-background py-1.5 pl-3 pr-32 text-base text-ink transition-[border-radius,border-color] duration-200 ease-out focus-within:border-open motion-reduce:transition-none md:pr-44"
          @click="inputRef?.focus()"
        >
          <span
            v-if="matchMode === 'CONTAINS'"
            data-testid="search-chip-contains"
            class="inline-flex max-w-full shrink-0 items-center gap-1 rounded-md border border-hairline bg-lift-strong py-0.5 pl-2 pr-1 text-xs font-medium text-ink"
          >
            <span>{{ t('searchFilters.containsChip') }}</span>
            <button
              type="button"
              data-testid="search-chip-contains-remove"
              class="inline-flex h-4 w-4 items-center justify-center rounded text-ink-faint transition-colors hover:bg-surface-hover hover:text-ink"
              :aria-label="t('searchFilters.removeContains')"
              @click.stop="removeContainsChip"
            >
              <UiBaseIcon :path="mdiClose" w="w-3" h="h-3" size="12" />
            </button>
          </span>

          <span
            v-for="slug in grammarSlugs"
            :key="slug"
            data-testid="search-chip-grammar"
            :data-slug="slug"
            class="inline-flex max-w-[14rem] shrink-0 items-center gap-1 rounded-md border border-hairline bg-lift-strong py-0.5 pl-2 pr-1 text-xs font-medium text-ink"
          >
            <span class="text-ink-faint">{{ t('searchFilters.grammarChipPrefix') }}</span>
            <span class="truncate" lang="ja">{{ grammarChipLabel(slug) }}</span>
            <button
              type="button"
              data-testid="search-chip-grammar-remove"
              class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-faint transition-colors hover:bg-surface-hover hover:text-ink"
              :aria-label="t('searchFilters.removeGrammar', { pattern: grammarChipLabel(slug) })"
              @click.stop="removeGrammarChip(slug)"
            >
              <UiBaseIcon :path="mdiClose" w="w-3" h="h-3" size="12" />
            </button>
          </span>

          <input
            ref="inputRef"
            id="sentence-search-input"
            data-testid="search-input"
            v-model="query"
            v-on="inputHandlers"
            role="combobox"
            aria-autocomplete="list"
            :aria-expanded="showMenu"
            :aria-controls="ariaControls"
            :aria-activedescendant="activeOptionId ?? undefined"
            autocomplete="off"
            @pointerdown="openMenu"
            class="min-w-[7rem] flex-1 border-0 bg-transparent py-1.5 pl-1 text-base text-ink placeholder:text-ink-faint outline-none focus:ring-0"
            :placeholder="inputPlaceholder"
          />
        </div>

        <Transition
          enter-active-class="origin-top transition-[opacity,transform,border-radius] duration-200 ease-out motion-reduce:transition-none"
          enter-from-class="opacity-0 -translate-y-1.5 scale-y-[0.985] rounded-t-lg"
          leave-active-class="origin-top transition-[opacity,transform,border-radius] duration-150 ease-in motion-reduce:transition-none"
          leave-to-class="opacity-0 -translate-y-1.5 scale-y-[0.985] rounded-t-lg"
        >
          <SearchCommandMenu
            v-if="showMenu"
            :mode="menuMode"
            :filter-options="filterOptions"
            :recents="recentItems"
            :show-recents-section="showRecentsSection"
            :grammar-points="filteredGrammarPoints"
            :grammar-loading="grammarCatalog.loading.value"
            :grammar-failed="grammarCatalog.failed.value"
            :selected-grammar-slugs="grammarSlugs"
            :grammar-filter="effectiveGrammarFilter"
            :grammar-typed-in-main="typedGrammar.active"
            :active-option-id="activeOptionId"
            :recents-loading="recents.loading.value"
            :recents-clearing="recents.clearing.value"
            :show-see-all="user.isLoggedIn"
            :accented="isWindowFocused"
            @select-filter="handleSelectFilter"
            @select-recent="runRecent"
            @forget-recent="forgetRecent"
            @clear-recents="clearRecents"
            @toggle-grammar="toggleGrammarPoint"
            @update:grammar-filter="grammarFilterText = $event"
            @exit-grammar="exitGrammarSubmenu"
            @activate="activeOptionId = $event"
            @deactivate="activeOptionId = null"
          />
        </Transition>

        <!--
          The clear button and the shortcut hint share one strip, the button
          first so it sits inboard of the hint and the two never overlap: the
          box reserves both (`pr-32`, and `md:pr-44` where the hint is also
          showing). The strip stays `pointer-events-none` so the hint cannot
          swallow a click meant for the field, and only the buttons opt back in.
        -->
        <div class="absolute inset-y-0 end-3 flex items-center gap-x-2 pointer-events-none">
          <button
            v-if="hasAnyContent"
            type="button"
            data-testid="search-clear"
            :aria-label="$t('common.clearSearch')"
            :title="$t('common.clearSearch')"
            class="pointer-events-auto cursor-pointer inline-flex justify-center items-center rounded-md p-1.5 text-ink-faint hover:text-ink hover:bg-control transition-colors motion-reduce:transition-none"
            @click="clearAll">
            <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" size="20" />
          </button>
          <!--
            Normal search, below `md` only, where the full-size search button is
            gone. The keyboard's Go key still submits, but it is only there while
            the keyboard is up: a reader who pasted a query, took one off the
            history, or simply put the keyboard away had nothing left to press.
            Inboard of simultaneous search, so the two keep the order they have
            above `md` and that button does not move from where it already sits.
          -->
          <button
            type="button"
            data-testid="search-inline"
            :aria-label="$t('common.search')"
            :title="$t('common.search')"
            class="md:hidden pointer-events-auto cursor-pointer inline-flex justify-center items-center rounded-md p-1.5 text-ink-faint hover:text-ink hover:bg-control transition-colors motion-reduce:transition-none"
            @click="submitFromSearchButton">
            <UiBaseIcon :path="mdiMagnify" w="w-5" h="h-5" size="20" />
          </button>
          <!--
            Simultaneous search, below `md` only. Its standalone button went with
            the search button when the pair was dropped for the keyboard's Go
            key, and it took the feature with it: Go replaces "search", but
            nothing replaced "search several at once", so on a phone there was no
            way in at all. It lands in this strip because the strip is already
            here and already reserved for by the box's padding -- and outboard
            of the clear button, so it keeps one position whether or not there is
            a query to clear.
          -->
          <button
            type="button"
            data-testid="search-batch-inline"
            :aria-label="$t('batchSearch.title')"
            :title="$t('batchSearch.title')"
            class="md:hidden pointer-events-auto cursor-pointer inline-flex justify-center items-center rounded-md p-1.5 text-ink-faint hover:text-ink hover:bg-control transition-colors motion-reduce:transition-none"
            @click="showBatchModal = true">
            <UiBaseIcon :path="mdiTextSearch" w="w-5" h="h-5" size="20" />
          </button>
          <span
            class="hidden md:inline-flex items-center whitespace-nowrap py-3 text-center gap-x-1 text-base text-gray-400 dark:text-white">
            <kbd
              class="min-h-[30px] min-w-[30px] inline-flex justify-center items-center py-1 px-1.5 font-mono text-sm rounded-md bg-control border border-hairline text-ink">
              <svg aria-hidden="true" class="flex-shrink-0 size-4" xmlns="http://www.w3.org/2000/svg" width="24" height="24"
                viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
                stroke-linejoin="round">
                <path d="M9 18v-6H5l7-7 7 7h-4v6H9z"></path>
              </svg>
            </kbd>
            +
            <kbd
              class="min-h-[30px] min-w-[30px] inline-flex justify-center items-center py-1 px-1.5 font-mono text-sm rounded-md bg-control border border-hairline text-ink">
              S
            </kbd>
          </span>
        </div>

      </div>
      <!--
        Gone below `md`, where two full-size buttons cost a third of the bar. The
        input column takes the width back, and the menu is anchored to that
        column (`inset-x-0` in SearchCommandMenu), so it runs the full width of
        the bar without being repositioned. Neither action is lost with them:
        the strip inside the field carries both at icon size.
      -->
      <div class="hidden md:grid grid-cols-2 gap-2">
        <button type="button"
          data-testid="search-button"
          :aria-label="$t('common.search')"
          :title="$t('common.search')"
          class="col-span-1 py-4 px-4 border border-hairline inline-flex justify-center items-center text-sm font-semibold rounded-lg bg-button-primary-main text-white hover:bg-button-primary-hover disabled:opacity-50 disabled:pointer-events-none"
          @click="submitFromSearchButton">
          <svg aria-hidden="true" class="flex-shrink-0 size-5" xmlns="http://www.w3.org/2000/svg" width="24" height="24"
            viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
            stroke-linejoin="round">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
        </button>

        <button type="button"
          :aria-label="$t('batchSearch.title')"
          :title="$t('batchSearch.title')"
          class="col-span-1 py-4 px-4 border border-hairline inline-flex justify-center items-center text-sm font-semibold rounded-lg bg-button-primary-main text-white hover:bg-button-primary-hover disabled:opacity-50 disabled:pointer-events-none"
          @click="showBatchModal = true">
          <UiBaseIcon :path="mdiTextSearch" w="w-5 md:w-5" h="h-5 md:h-5" size="20" class="" />
        </button>
      </div>
    </div>
  </div>
</template>
