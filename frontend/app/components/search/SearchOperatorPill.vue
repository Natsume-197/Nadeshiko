<script setup lang="ts">
import { OPERATOR_HUES, operatorLabel, type SearchOperatorKind } from '~/utils/searchPopover';

/**
 * A typed search key (`exact:`, `grammar:` …) as a coloured pill: in the menu that teaches the syntax and on the chip
 * a committed token becomes, so the two read as the same thing. One hue per key, mixed with `--ink` for the text so it
 * keeps its contrast in the light theme as well as the dark one. A ruled-out key (`-grammar:`) wears Exclude's hue.
 */
const props = defineProps<{
  kind: SearchOperatorKind;
  negated?: boolean;
}>();
</script>

<template>
  <span
    class="inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-xs font-medium leading-4 text-[color-mix(in_srgb,var(--op)_70%,var(--ink))] border-[color-mix(in_srgb,var(--op)_45%,transparent)] bg-[color-mix(in_srgb,var(--op)_14%,transparent)]"
    :style="{ '--op': OPERATOR_HUES[props.negated ? 'exclude' : props.kind] }"
    :data-operator="props.kind"
  >
    <slot>{{ operatorLabel(props.kind, props.negated) }}:</slot>
  </span>
</template>
