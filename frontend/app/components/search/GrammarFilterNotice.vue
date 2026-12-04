<script setup lang="ts">
import { mdiBookOpenVariantOutline, mdiClose } from '@mdi/js';
import { buildGrammarPath, type SearchableGrammarPoint } from '~/utils/grammar';

/**
 * Compact strip above search results when one or more grammar filters (`?grammar=`) are active: links each point
 * straight to its lesson page and lets the reader drop one without reopening the search bar.
 */
defineProps<{
  slugs: readonly string[];
  catalog: ReadonlyMap<string, SearchableGrammarPoint>;
}>();

const emit = defineEmits<{
  remove: [slug: string];
}>();

const { t } = useI18n();
const localePath = useLocalePath();
</script>

<template>
  <div
    v-if="slugs.length > 0"
    data-testid="grammar-filter-notice"
    class="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm text-ink-muted md:px-0"
  >
    <UiBaseIcon :path="mdiBookOpenVariantOutline" size="16" class="shrink-0 text-ink-faint" />
    <span>{{ t('searchFilters.activeGrammarPrefix') }}</span>
    <span
      v-for="slug in slugs"
      :key="slug"
      data-testid="grammar-filter-notice-chip"
      class="inline-flex items-center gap-1 rounded-full border border-hairline bg-lift-strong py-0.5 pl-2.5 pr-1 text-xs font-medium text-ink"
    >
      <NuxtLink
        v-if="catalog.get(slug)"
        :to="localePath(buildGrammarPath(catalog.get(slug)!.name))"
        class="hover:underline"
        lang="ja"
      >
        {{ catalog.get(slug)!.pattern }}
      </NuxtLink>
      <span v-else>{{ slug }}</span>
      <button
        type="button"
        class="inline-flex h-4 w-4 items-center justify-center rounded-full text-ink-faint transition-colors hover:bg-surface-hover hover:text-ink"
        :aria-label="t('searchFilters.removeGrammar', { pattern: catalog.get(slug)?.pattern ?? slug })"
        @click="emit('remove', slug)"
      >
        <UiBaseIcon :path="mdiClose" w="w-3" h="h-3" size="12" />
      </button>
    </span>
  </div>
</template>
