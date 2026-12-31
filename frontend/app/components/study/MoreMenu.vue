<script setup lang="ts">
import { mdiDotsHorizontal } from '@mdi/js';

/** The "⋯" with what else can be done, another icon, or what goes in `button`. Its lines go in the slot. On a phone it is a
 * sheet. */
withDefaults(
  defineProps<{ id: string; label: string; buttonClass?: string; icon?: string; size?: number; width?: string; testId?: string; disabled?: boolean }>(),
  { buttonClass: 'nd-study-icon', icon: mdiDotsHorizontal, size: 20, width: 'min-w-56', testId: undefined },
);
</script>

<template>
  <SearchDropdownContainer :dropdown-id="id" teleport teleport-align="end" sheet :dropdown-container-class="`z-50 max-h-[calc(100dvh-16px)] max-w-[min(24rem,90vw)] overflow-y-auto overscroll-contain ${width}`">
    <template #default>
      <SearchDropdownMainButton :dropdown-id="id" :test-id="testId" :dropdown-button-class="buttonClass" :show-chevron="false" :aria-label="label" :title="$slots.button ? undefined : label" :disabled="disabled">
        <slot name="button"><UiBaseIcon :path="icon" w="w-5" h="h-5" :size="size" /></slot>
      </SearchDropdownMainButton>
    </template>
    <template #content>
      <SearchDropdownContent><slot /></SearchDropdownContent>
    </template>
  </SearchDropdownContainer>
</template>
