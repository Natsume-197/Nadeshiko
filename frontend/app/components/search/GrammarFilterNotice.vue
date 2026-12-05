<script setup lang="ts">
import { mdiBookOpenVariantOutline, mdiClose } from '@mdi/js';
import { buildGrammarPath, type SearchableGrammarPoint } from '~/utils/grammar';
import type { GrammarAccessOutcome } from '~/composables/useGrammarAccess';

/**
 * Compact strip above search results when grammar filters are active (`?grammar=`, `?grammarExclude=`): links each
 * point straight to its lesson page and lets the reader drop one without reopening the search bar. A ruled-out point
 * is struck through and marked `−`, so the two read differently at a glance.
 *
 * `access`: what the backend said about this combination. Today's free try says so; a limited one -- searched with
 * its first point only -- says why, with the one step that unlocks it.
 */
const props = withDefaults(
  defineProps<{
    slugs: readonly string[];
    excluded?: readonly string[];
    catalog: ReadonlyMap<string, SearchableGrammarPoint>;
    access?: GrammarAccessOutcome | null;
    words?: Record<string, string>;
  }>(),
  { excluded: () => [], access: null, words: () => ({}) },
);

const emit = defineEmits<{
  remove: [slug: string, excluded: boolean];
}>();

const { t } = useI18n();
const localePath = useLocalePath();
const { openLoginModal } = useLoginModal();

const ACCESS_MESSAGES: Partial<Record<GrammarAccessOutcome, string>> = {
  trial: 'searchFilters.noticeTrial',
  'limited-patreon': 'searchFilters.noticeLimitedPatreon',
  'limited-sign-in': 'searchFilters.noticeLimitedSignIn',
};

const chips = computed(() => [
  ...props.slugs.map((slug) => ({ slug, excluded: false })),
  ...props.excluded.map((slug) => ({ slug, excluded: true })),
]);
</script>

<template>
  <div
    v-if="chips.length > 0"
    data-testid="grammar-filter-notice"
    class="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm text-ink-muted md:px-0"
  >
    <UiBaseIcon :path="mdiBookOpenVariantOutline" size="16" class="shrink-0 text-ink-faint" />
    <span>{{ t('searchFilters.activeGrammarPrefix') }}</span>
    <span
      v-for="chip in chips"
      :key="`${chip.excluded ? '-' : ''}${chip.slug}`"
      data-testid="grammar-filter-notice-chip"
      :data-excluded="chip.excluded || undefined"
      class="inline-flex items-center gap-1 rounded-full border border-hairline bg-lift-strong py-0.5 pl-2.5 pr-1 text-xs font-medium text-ink"
    >
      <span v-if="chip.excluded" class="text-ink-faint" aria-hidden="true">−</span>
      <span v-if="chip.excluded" class="sr-only">{{ t('searchFilters.excludedGrammar') }}</span>
      <NuxtLink
        v-if="catalog.get(chip.slug)"
        :to="localePath(buildGrammarPath(catalog.get(chip.slug)!.name))"
        class="hover:underline"
        :class="chip.excluded ? 'line-through decoration-ink-faint' : ''"
        lang="ja"
      >
        {{ catalog.get(chip.slug)!.pattern }}
      </NuxtLink>
      <span v-else :class="chip.excluded ? 'line-through decoration-ink-faint' : ''">{{ chip.slug }}</span>
      <span v-if="!chip.excluded && words[chip.slug]" lang="ja">· {{ words[chip.slug] }}</span>
      <button
        type="button"
        class="inline-flex h-4 w-4 items-center justify-center rounded-full text-ink-faint transition-colors hover:bg-surface-hover hover:text-ink"
        :aria-label="t('searchFilters.removeGrammar', { pattern: catalog.get(chip.slug)?.pattern ?? chip.slug })"
        @click="emit('remove', chip.slug, chip.excluded)"
      >
        <UiBaseIcon :path="mdiClose" w="w-3" h="h-3" size="12" />
      </button>
    </span>
    <p
      v-if="access && ACCESS_MESSAGES[access]"
      class="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted"
      data-testid="grammar-filter-notice-access"
      :data-access="access"
    >
      <span>{{ t(ACCESS_MESSAGES[access] ?? '') }}</span>
      <button
        v-if="access === 'limited-sign-in'"
        type="button"
        class="font-medium text-ink underline-offset-2 hover:underline"
        @click="openLoginModal('grammar_combo')"
      >
        {{ t('searchFilters.grammarComboSignIn') }}
      </button>
      <NuxtLink :to="localePath('/support')" class="font-medium text-ink underline-offset-2 hover:underline">
        {{ t('searchFilters.grammarComboSeePatreon') }}
      </NuxtLink>
    </p>
  </div>
</template>
