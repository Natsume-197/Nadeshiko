<script setup lang="ts" generic="T extends string | number | null">
/** One of several, chosen from a menu: a box with what there is now or, on a phone, only its name. The menu can say what
 * each one is. */
const props = defineProps<{
  name: string;
  options: ReadonlyArray<{ value: T; label: string; about?: string; icon?: string; plus?: boolean }>;
  placeholder?: string;
  /** The side of the box that the menu lines up with. */
  align?: 'start' | 'end';
  /** For the head of a box. */
  small?: boolean;
  testId?: string;
  disabled?: boolean;
}>();
const model = defineModel<T>({ required: true });

const now = computed(() => props.options.find((option) => option.value === model.value)?.label ?? props.placeholder ?? '');
</script>

<template>
  <SearchDropdownContainer
    dropdown-id="nd-study-select"
    teleport
    :teleport-align="align ?? 'end'"
    sheet
    dropdown-container-class="z-50 min-w-52 max-w-[min(26rem,90vw)] max-h-[60dvh] overflow-y-auto"
  >
    <template #default>
      <SearchDropdownMainButton
        dropdown-id="nd-study-select"
        :test-id="testId"
        :dropdown-button-class="small ? 'nd-study-select is-small' : 'nd-study-select'"
        :aria-label="now ? `${name}: ${now}` : name"
        :disabled="disabled"
        :data-value="model ?? ''"
      >
        <span class="min-w-0 flex-1 truncate text-start">{{ now }}</span>
      </SearchDropdownMainButton>
    </template>
    <template #content>
      <SearchDropdownContent>
        <StudyMenuItem
          v-for="option in options"
          :key="String(option.value)"
          :text="option.label"
          :about="option.about"
          :icon="option.icon"
          :plus="option.plus"
          :chosen="option.value === model"
          :data-value="option.value ?? ''"
          @click="model = option.value"
        />
      </SearchDropdownContent>
    </template>
  </SearchDropdownContainer>
</template>
