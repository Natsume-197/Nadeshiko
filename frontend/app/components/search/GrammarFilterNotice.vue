<script setup lang="ts">
import type { GrammarAccessOutcome } from '~/composables/useGrammarAccess';
import type { SearchableGrammarPoint } from '~/utils/grammar';

/**
 * Shown above search results only when the backend reports a combination access outcome (`trial`,
 * `limited-patreon`, `limited-sign-in`). Active grammar chips already live in the search bar.
 */
const props = withDefaults(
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

const isLimited = computed(() => props.access === 'limited-sign-in' || props.access === 'limited-patreon');
</script>

<template>
  <div
    v-if="access && ACCESS_MESSAGES[access]"
    data-testid="grammar-filter-notice"
    :class="
      isLimited
        ? 'mx-4 my-6 rounded-xl border border-hairline bg-surface px-6 py-8 text-center md:mx-0'
        : 'flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs text-ink-muted md:px-0'
    "
  >
    <div
      v-if="isLimited"
      class="mx-auto flex max-w-md flex-col items-center gap-4"
      data-testid="grammar-filter-notice-access"
      :data-access="access"
    >
      <p class="text-sm font-medium text-ink">
        {{ t(ACCESS_MESSAGES[access] ?? '') }}
      </p>
      <div class="flex flex-wrap items-center justify-center gap-3">
        <button
          v-if="access === 'limited-sign-in'"
          type="button"
          class="nd-btn-primary px-4 py-2 text-sm font-medium"
          @click="openLoginModal('grammar_combo')"
        >
          {{ t('searchFilters.grammarComboSignIn') }}
        </button>
        <NuxtLink
          :to="localePath('/supporters')"
          :class="
            access === 'limited-sign-in'
              ? 'nd-btn px-4 py-2 text-sm font-medium'
              : 'nd-btn-primary px-4 py-2 text-sm font-medium'
          "
        >
          {{ t('searchFilters.grammarComboSeePatreon') }}
        </NuxtLink>
      </div>
    </div>
    <p
      v-else
      class="flex flex-wrap items-center gap-x-3 gap-y-1"
      data-testid="grammar-filter-notice-access"
      :data-access="access"
    >
      <span>{{ t(ACCESS_MESSAGES[access] ?? '') }}</span>
      <NuxtLink :to="localePath('/supporters')" class="font-medium text-ink underline-offset-2 hover:underline">
        {{ t('searchFilters.grammarComboSeePatreon') }}
      </NuxtLink>
    </p>
  </div>
</template>
