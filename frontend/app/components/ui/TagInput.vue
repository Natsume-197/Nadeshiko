<script setup lang="ts">
import { mdiClose } from '@mdi/js';

/**
 * A list of single-word tags edited as chips, the way Anki's own tag box works:
 * Enter, Space, comma or Tab turns the text into a tag, Backspace on an empty
 * box takes the last one back, and a pasted list is split on spaces and commas.
 */
const props = withDefaults(
  defineProps<{
    id?: string;
    disabled?: boolean;
    placeholder?: string;
    /** Known tags offered while typing, e.g. the ones already in the collection. */
    suggestions?: readonly string[];
    max?: number;
    maxLength?: number;
    removeLabel?: (tag: string) => string;
  }>(),
  { suggestions: () => [], max: 20, maxLength: 100 },
);

const tags = defineModel<string[]>({ required: true });

const draft = ref('');
const input = ref<HTMLInputElement | null>(null);
const focused = ref(false);
const highlighted = ref(-1);
const dismissed = ref(false);
const listId = `${useId()}-tags-list`;

const isFull = computed(() => tags.value.length >= props.max);

const matches = computed(() => {
  const query = draft.value.trim().toLowerCase();
  if (!query) return [];
  const taken = new Set(tags.value.map((tag) => tag.toLowerCase()));
  return props.suggestions
    .filter((tag) => !taken.has(tag.toLowerCase()) && tag.toLowerCase().includes(query))
    .sort((a, b) => Number(!a.toLowerCase().startsWith(query)) - Number(!b.toLowerCase().startsWith(query)))
    .slice(0, 8);
});

const showList = computed(() => focused.value && !dismissed.value && matches.value.length > 0 && !isFull.value);

watch(matches, () => {
  highlighted.value = -1;
});

function addTags(raw: string) {
  const next = [...tags.value];
  for (const piece of raw.split(/[\s,，、]+/)) {
    const tag = piece.slice(0, props.maxLength);
    if (!tag || next.length >= props.max) continue;
    if (next.some((existing) => existing.toLowerCase() === tag.toLowerCase())) continue;
    next.push(tag);
  }
  if (next.length !== tags.value.length) tags.value = next;
}

function commit() {
  if (!draft.value.trim()) {
    draft.value = '';
    return;
  }
  addTags(draft.value);
  draft.value = '';
}

function pick(tag: string) {
  addTags(tag);
  draft.value = '';
  input.value?.focus();
}

function remove(index: number) {
  tags.value = tags.value.filter((_, i) => i !== index);
  input.value?.focus();
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  const { key } = event;

  if (showList.value && (key === 'ArrowDown' || key === 'ArrowUp')) {
    event.preventDefault();
    // Cycle through the options and back to the typed text (-1).
    const slots = matches.value.length + 1;
    const step = key === 'ArrowDown' ? 1 : -1;
    highlighted.value = ((highlighted.value + 1 + step + slots) % slots) - 1;
    return;
  }
  if (key === 'Escape' && showList.value) {
    event.preventDefault();
    highlighted.value = -1;
    dismissed.value = true;
    return;
  }
  if (key === 'Enter' || key === ',' || key === ' ' || (key === 'Tab' && draft.value.trim())) {
    if (key === 'Enter' || key === 'Tab' || draft.value.trim()) event.preventDefault();
    const chosen = showList.value && highlighted.value >= 0 ? matches.value[highlighted.value] : undefined;
    if (chosen) pick(chosen);
    else commit();
    return;
  }
  if (key === 'Backspace' && !draft.value && tags.value.length) {
    event.preventDefault();
    draft.value = tags.value[tags.value.length - 1] ?? '';
    tags.value = tags.value.slice(0, -1);
  }
}

function onInput() {
  dismissed.value = false;
  // Mobile keyboards send no keydown for the space or comma, only the text.
  if (/[\s,，、]/.test(draft.value)) commit();
}

function onPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text') ?? '';
  if (!/[\s,，、]/.test(text)) return;
  event.preventDefault();
  addTags(draft.value + text);
  draft.value = '';
}

function onBlur() {
  focused.value = false;
  commit();
}
</script>

<template>
  <div class="relative">
    <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a click on the box's padding focuses the input, which owns the keyboard -->
    <div
      class="nd-input nd-tag-input flex !h-auto min-h-9 flex-wrap items-center gap-1.5 !py-1 cursor-text"
      :class="{ 'opacity-60 cursor-not-allowed': disabled }"
      @click="input?.focus()"
    >
      <span
        v-for="(tag, index) in tags"
        :key="tag"
        class="inline-flex max-w-full items-center gap-0.5 rounded-md bg-lift-strong py-0.5 pl-2 pr-0.5 text-sm text-ink"
      >
        <span class="truncate">{{ tag }}</span>
        <button
          v-if="!disabled"
          type="button"
          class="grid h-5 w-5 shrink-0 place-items-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink"
          :aria-label="removeLabel ? removeLabel(tag) : tag"
          @click.stop="remove(index)"
        >
          <UiBaseIcon :path="mdiClose" size="14" />
        </button>
      </span>
      <input
        :id="id"
        ref="input"
        v-model="draft"
        :disabled="disabled || isFull"
        :placeholder="tags.length ? undefined : placeholder"
        :maxlength="maxLength"
        role="combobox"
        aria-autocomplete="list"
        :aria-expanded="showList"
        :aria-controls="listId"
        :aria-activedescendant="showList && highlighted >= 0 ? `${listId}-${highlighted}` : undefined"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        class="min-w-[6rem] flex-1 border-0 bg-transparent p-0 py-0.5 text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-0 disabled:hidden"
        :class="{ hidden: isFull }"
        @keydown="onKeydown"
        @input="onInput"
        @paste="onPaste"
        @focus="focused = true"
        @blur="onBlur"
      />
    </div>
    <div
      v-if="showList"
      :id="listId"
      role="listbox"
      class="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-auto rounded-lg border border-hairline bg-surface p-1 shadow-lg"
    >
      <!-- biome-ignore lint/a11y/useFocusableInteractive: option driven by aria-activedescendant -->
      <div
        v-for="(tag, index) in matches"
        :id="`${listId}-${index}`"
        :key="tag"
        role="option"
        :aria-selected="index === highlighted"
        class="cursor-pointer truncate rounded-md px-2.5 py-1.5 text-sm text-ink"
        :class="index === highlighted ? 'bg-surface-hover' : 'hover:bg-surface-hover'"
        @mousedown.prevent="pick(tag)"
      >
        {{ tag }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.nd-tag-input:focus-within {
  border-color: var(--input-focus-ring);
}
</style>
