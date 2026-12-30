<script setup lang="ts">
import { mdiCheck } from '@mdi/js';
import { NuxtLink } from '#components';

/** A line of a menu: something to do, a place to go to or, where one is chosen, each of them. Something else than an icon
 * can go before its name, in the slot. */
const props = withDefaults(
  defineProps<{
    text: string;
    icon?: string;
    about?: string;
    /** At its end, such as how many there are. */
    end?: string;
    to?: string;
    /** Whether it is the one there is now, where one is chosen. */
    chosen?: boolean;
    /** What says that it is the one, instead of a tick. */
    mark?: string;
    danger?: boolean;
    /** It is part of Plus, which they do not have. */
    plus?: boolean;
  }>(),
  { chosen: undefined },
);
const kind = computed(() => (props.to ? { to: props.to } : { type: 'button', disabled: undefined }));
</script>

<template>
  <component
    :is="to ? NuxtLink : 'button'"
    v-bind="kind"
    class="nd-menu-item menu-item"
    :class="{ 'is-selected': chosen, 'is-danger': danger, 'is-two': about }"
    :aria-current="chosen || undefined"
  >
    <UiBaseIcon v-if="icon" :path="icon" w="w-[18px]" h="h-[18px]" :size="18" class="menu-item__icon" />
    <slot />
    <span class="menu-item__text">{{ text }}<small v-if="about">{{ about }}</small></span>
    <span v-if="end" class="menu-item__end">{{ end }}</span>
    <StudyPlusMark v-if="plus" />
    <UiBaseIcon v-if="chosen" :path="mark ?? mdiCheck" w="w-[18px]" h="h-[18px]" :size="18" class="menu-item__check" />
  </component>
</template>

<style scoped>
.menu-item {
  gap: 12px;
}

.menu-item__icon,
.menu-item__check {
  flex-shrink: 0;
}

.menu-item__text {
  min-width: 0;
  flex: 1;
  overflow-wrap: anywhere;
}

.menu-item__text small {
  display: block;
  font-size: 12.5px;
  line-height: 1.35;
  color: var(--ink-muted);
}

.is-two .menu-item__text {
  color: var(--ink);
}

.menu-item__end {
  padding-inline-start: 12px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.nd-menu-sheet .menu-item {
  gap: 16px;
}

.nd-menu-sheet .menu-item__text small {
  font-size: 14px;
}

.nd-menu-sheet .menu-item__end {
  font-size: 14px;
}
</style>
