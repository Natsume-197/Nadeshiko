<script setup lang="ts">
import { mdiClose } from '@mdi/js';
import { OPERATOR_HUES, type SearchOperatorKind } from '~/utils/searchPopover';

/**
 * An applied filter inside the search bar, read as one block: the key in its colour and bold, the value as plain
 * text, on a filled tile (`exact: 食べる`, `grammar: 〜ている`). The menu's pill for the same key wears the same
 * colour, so what was picked is visibly what is now applied.
 */
const props = defineProps<{
  kind: SearchOperatorKind;
  /** The value as the reader reads it: the phrase, the word, a grammar point's pattern. */
  label: string;
  /** Accessible name of the remove button. */
  removeLabel: string;
}>();

const emit = defineEmits<{ remove: [] }>();
</script>

<template>
  <span
    class="group/chip inline-flex max-w-[16rem] shrink-0 items-center gap-1 rounded-md bg-lift-strong py-0.5 pl-2 pr-1 text-sm leading-6"
    :style="{ '--op': OPERATOR_HUES[props.kind] }"
    :data-operator="props.kind"
  >
    <span class="shrink-0 font-semibold text-[color-mix(in_srgb,var(--op)_70%,var(--ink))]">{{ props.kind }}:</span>
    <span v-if="props.label" class="truncate text-ink" lang="ja">{{ props.label }}</span>
    <button
      type="button"
      data-testid="search-chip-remove"
      class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-faint transition-colors hover:bg-surface-hover hover:text-ink"
      :aria-label="props.removeLabel"
      :title="props.removeLabel"
      @click.stop="emit('remove')"
    >
      <UiBaseIcon :path="mdiClose" w="w-3.5" h="h-3.5" size="14" />
    </button>
  </span>
</template>
