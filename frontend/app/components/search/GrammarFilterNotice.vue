<script setup lang="ts">
import { mdiBookOpenVariantOutline, mdiClose } from '@mdi/js';
import { buildGrammarPath, type SearchableGrammarPoint } from '~/utils/grammar';

/**
 * Compact strip above search results when grammar filters are active (`?grammar=`, `?grammarExclude=`): links each
 * point straight to its lesson page and lets the reader drop one without reopening the search bar. A ruled-out point
 * is struck through and marked `−`, so the two read differently at a glance.
 */
const props = withDefaults(
  defineProps<{
    slugs: readonly string[];
    excluded?: readonly string[];
    catalog: ReadonlyMap<string, SearchableGrammarPoint>;
  }>(),
  { excluded: () => [] },
);

const emit = defineEmits<{
  remove: [slug: string, excluded: boolean];
}>();

const { t } = useI18n();
const localePath = useLocalePath();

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
      <button
        type="button"
        class="inline-flex h-4 w-4 items-center justify-center rounded-full text-ink-faint transition-colors hover:bg-surface-hover hover:text-ink"
        :aria-label="t('searchFilters.removeGrammar', { pattern: catalog.get(chip.slug)?.pattern ?? chip.slug })"
        @click="emit('remove', chip.slug, chip.excluded)"
      >
        <UiBaseIcon :path="mdiClose" w="w-3" h="h-3" size="12" />
      </button>
    </span>
  </div>
</template>
