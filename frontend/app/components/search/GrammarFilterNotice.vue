<script setup lang="ts">
import type { GrammarAccessOutcome } from '~/composables/useGrammarAccess';
import type { SearchableGrammarPoint } from '~/utils/grammar';

/**
 * Shown above search results only when the backend reports a combination access outcome (`trial`,
 * `limited-patreon`, `limited-sign-in`). Active grammar chips already live in the search bar.
 */
withDefaults(
  defineProps<{
    slugs?: readonly string[];
    excluded?: readonly string[];
    catalog?: ReadonlyMap<string, SearchableGrammarPoint>;
    access?: GrammarAccessOutcome | null;
    words?: Record<string, string>;
  }>(),
  { slugs: () => [], excluded: () => [], catalog: () => new Map(), access: null, words: () => ({}) },
);

const { t } = useI18n();
const localePath = useLocalePath();
const { openLoginModal } = useLoginModal();

const ACCESS_MESSAGES: Partial<Record<GrammarAccessOutcome, string>> = {
  trial: 'searchFilters.noticeTrial',
  'limited-patreon': 'searchFilters.noticeLimitedPatreon',
  'limited-sign-in': 'searchFilters.noticeLimitedSignIn',
};
</script>

<template>
  <div
    v-if="access && ACCESS_MESSAGES[access]"
    data-testid="grammar-filter-notice"
    class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs text-ink-muted md:px-0"
  >
    <p
      class="flex flex-wrap items-center gap-x-3 gap-y-1"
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
