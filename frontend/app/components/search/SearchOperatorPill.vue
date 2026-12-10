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
    class="inline-flex items-center rounded-md bg-[color-mix(in_srgb,var(--op)_14%,transparent)] px-1.5 py-0.5 text-xs font-semibold leading-4 text-[color-mix(in_srgb,var(--op)_72%,var(--ink))]"
    :style="{ '--op': OPERATOR_HUES[props.negated ? 'exclude' : props.kind] }"
    :data-operator="props.kind"
  >
    <slot>{{ operatorLabel(props.kind, props.negated) }}:</slot>
  </span>
</template>
