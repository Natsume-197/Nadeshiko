<script setup lang="ts">
import { onClickOutside } from '@vueuse/core';
import {
  mdiArrowLeft,
  mdiBookCheckOutline,
  mdiCheck,
  mdiChevronRight,
  mdiEyeOff,
  mdiMagnify,
  mdiPlus,
} from '@mdi/js';

export interface FilterOption {
  value: string;
  label: string;
  meta?: string;
}

export interface FilterFieldDef {
  key: string;
  label: string;
  value: string;
  valueLabel: string;
  options: FilterOption[];
  icon?: string;
  section?: 'catalog' | 'personal';
}

const props = defineProps<{
  fields: readonly FilterFieldDef[];
  hasHiddenContent: boolean;
  showHidden: boolean;
  showCoverageHook: boolean;
}>();

const emit = defineEmits<{
  set: [key: string, value: string];
  clearAll: [];
  toggleHidden: [];
  openCoverageSetup: [];
}>();

const { t } = useI18n();
const root = ref<HTMLElement | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);
const open = ref(false);
const activeFieldKey = ref<string | null>(null);
const term = ref('');

onClickOutside(root, () => close());

const activeField = computed(() =>
  activeFieldKey.value ? props.fields.find((f) => f.key === activeFieldKey.value) ?? null : null,
);

const availableFields = computed(() => props.fields.filter((f) => f.options.length > 0 || f.value));

const filteredFields = computed(() => {
  const q = term.value.trim().toLowerCase();
  if (!q) return availableFields.value;
  return availableFields.value.filter((f) => f.label.toLowerCase().includes(q));
});

const catalogFields = computed(() => filteredFields.value.filter((f) => f.section !== 'personal'));
const personalFields = computed(() => filteredFields.value.filter((f) => f.section === 'personal'));

// When typing at step 1, also offer direct value matches (e.g. typing "kyoto" -> Studio · Kyoto Animation).
const directMatches = computed(() => {
  const q = term.value.trim().toLowerCase();
  if (q.length < 2 || activeField.value) return [];
  const matches: Array<{ fieldKey: string; fieldLabel: string; value: string; label: string; active: boolean }> = [];
  for (const field of availableFields.value) {
    for (const opt of field.options) {
      if (opt.label.toLowerCase().includes(q)) {
        matches.push({
          fieldKey: field.key,
          fieldLabel: field.label,
          value: opt.value,
          label: opt.label,
          active: field.value === opt.value,
        });
        if (matches.length >= 8) return matches;
      }
    }
  }
  return matches;
});

const filteredOptions = computed(() => {
  const field = activeField.value;
  if (!field) return [];
  const q = term.value.trim().toLowerCase();
  if (!q) return field.options;
  return field.options.filter((opt) => opt.label.toLowerCase().includes(q));
});

const activePills = computed(() => props.fields.filter((f) => Boolean(f.value)));

function openMenu(fieldKey: string | null = null) {
  if (open.value && activeFieldKey.value === fieldKey) {
    close();
    return;
  }
  activeFieldKey.value = fieldKey;
  term.value = '';
  open.value = true;
  nextTick(() => searchInput.value?.focus());
}

function selectField(key: string) {
  activeFieldKey.value = key;
  term.value = '';
  nextTick(() => searchInput.value?.focus());
}

function goBack() {
  activeFieldKey.value = null;
  term.value = '';
  nextTick(() => searchInput.value?.focus());
}

function pickValue(key: string, value: string) {
  const field = props.fields.find((f) => f.key === key);
  const next = field?.value === value ? '' : value;
  emit('set', key, next);
  close();
}

function close() {
  open.value = false;
  activeFieldKey.value = null;
  term.value = '';
}

defineExpose({ openMenu });
</script>

<template>
  <div ref="root" class="relative inline-flex items-center">
    <button
      type="button"
      data-testid="media-more-filters-button"
      :aria-expanded="open"
      class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-button-primary-main px-3 text-sm font-medium text-ink transition-colors hover:bg-surface-hover"
      @click="openMenu(null)"
    >
      <UiBaseIcon :path="mdiPlus" size="16" w="w-4" h="h-4" />
      <span>{{ t('searchFilters.title') }}</span>
    </button>

    <div
      v-if="open"
      role="dialog"
      data-testid="media-filter-popover"
      class="absolute start-0 top-full z-40 mt-1.5 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-hairline bg-card-background shadow-xl"
      @keydown.esc.stop="close"
    >
      <div class="flex items-center gap-1.5 border-b border-hairline px-2.5 py-2">
        <button
          v-if="activeField"
          type="button"
          class="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-control-hover hover:text-ink"
          :aria-label="t('searchFilters.title')"
          @click="goBack"
        >
          <UiBaseIcon :path="mdiArrowLeft" size="15" />
        </button>
        <UiBaseIcon v-else :path="mdiMagnify" size="15" class="shrink-0 text-ink-muted" />
        <input
          ref="searchInput"
          v-model="term"
          type="search"
          class="w-full min-w-0 bg-transparent text-xs text-ink outline-none placeholder:text-ink-muted"
          :placeholder="activeField ? activeField.label : t('mediaBrowse.filters.search')"
        />
      </div>

      <div class="max-h-72 overflow-y-auto overscroll-contain p-1">
        <!-- Step 2: values of chosen field -->
        <template v-if="activeField">
          <button
            v-if="activeField.value"
            type="button"
            class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs text-ink-muted transition-colors hover:bg-control-hover hover:text-ink"
            @click="pickValue(activeField.key, activeField.value)"
          >
            <span>{{ t('mediaBrowse.filters.any') }}</span>
          </button>
          <button
            v-for="opt in filteredOptions"
            :key="opt.value"
            type="button"
            :data-testid="`media-filter-option-${opt.value}`"
            class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs transition-colors hover:bg-control-hover"
            :class="activeField.value === opt.value ? 'font-semibold text-brand' : 'text-ink'"
            @click="pickValue(activeField.key, opt.value)"
          >
            <span class="truncate">{{ opt.label }}</span>
            <span class="inline-flex shrink-0 items-center gap-1.5">
              <span v-if="opt.meta" class="text-[11px] font-normal tabular-nums text-ink-muted">{{ opt.meta }}</span>
              <UiBaseIcon v-if="activeField.value === opt.value" :path="mdiCheck" size="14" class="shrink-0" />
            </span>
          </button>
          <p v-if="!filteredOptions.length" class="px-2.5 py-3 text-center text-xs text-ink-muted">
            {{ t('episodePrep.noMatch') }}
          </p>
        </template>

        <!-- Step 1: pick a filter property (or jump directly to a matched value) -->
        <template v-else>
          <template v-if="directMatches.length">
            <button
              v-for="match in directMatches"
              :key="`${match.fieldKey}:${match.value}`"
              type="button"
              class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs transition-colors hover:bg-control-hover"
              :class="match.active ? 'font-semibold text-brand' : 'text-ink'"
              @click="pickValue(match.fieldKey, match.value)"
            >
              <span class="min-w-0 truncate">
                <span class="text-ink-muted">{{ match.fieldLabel }} · </span>
                <span>{{ match.label }}</span>
              </span>
              <UiBaseIcon v-if="match.active" :path="mdiCheck" size="14" class="shrink-0" />
            </button>
            <div v-if="filteredFields.length" class="my-1 border-t border-hairline" />
          </template>

          <button
            v-for="field in catalogFields"
            :key="field.key"
            type="button"
            :data-testid="`media-filter-field-${field.key}`"
            class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs text-ink transition-colors hover:bg-control-hover"
            @click="selectField(field.key)"
          >
            <span class="inline-flex min-w-0 items-center gap-1.5">
              <UiBaseIcon v-if="field.icon" :path="field.icon" size="14" class="shrink-0 text-ink-muted" />
              <span class="truncate font-medium">{{ field.label }}</span>
            </span>
            <span class="inline-flex shrink-0 items-center gap-1 text-ink-muted">
              <span v-if="field.valueLabel" class="max-w-[7rem] truncate text-brand">{{ field.valueLabel }}</span>
              <UiBaseIcon :path="mdiChevronRight" size="14" />
            </span>
          </button>

          <template v-if="personalFields.length">
            <div v-if="catalogFields.length" class="my-1 border-t border-hairline" />
            <button
              v-for="field in personalFields"
              :key="field.key"
              type="button"
              :data-testid="`media-filter-field-${field.key}`"
              class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs text-ink transition-colors hover:bg-control-hover"
              @click="selectField(field.key)"
            >
              <span class="inline-flex min-w-0 items-center gap-1.5">
                <UiBaseIcon v-if="field.icon" :path="field.icon" size="14" class="shrink-0 text-ink-muted" />
                <span class="truncate font-medium">{{ field.label }}</span>
              </span>
              <span class="inline-flex shrink-0 items-center gap-1 text-ink-muted">
                <span v-if="field.valueLabel" class="max-w-[7rem] truncate text-brand">{{ field.valueLabel }}</span>
                <UiBaseIcon :path="mdiChevronRight" size="14" />
              </span>
            </button>
          </template>

          <template v-if="!term.trim() && (hasHiddenContent || showCoverageHook)">
            <div class="my-1 border-t border-hairline" />
            <button
              v-if="hasHiddenContent"
              type="button"
              class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-start text-xs transition-colors hover:bg-control-hover"
              :class="showHidden ? 'font-semibold text-brand' : 'text-ink'"
              :aria-pressed="showHidden"
              @click="
                emit('toggleHidden');
                close();
              "
            >
              <span class="inline-flex items-center gap-1.5">
                <UiBaseIcon :path="mdiEyeOff" size="14" />
                <span>{{ showHidden ? t('mediaBrowse.hideHiddenMedia') : t('mediaBrowse.showHiddenMedia') }}</span>
              </span>
              <UiBaseIcon v-if="showHidden" :path="mdiCheck" size="14" />
            </button>

            <button
              v-if="showCoverageHook"
              type="button"
              data-testid="media-coverage-hook"
              :title="t('mediaBrowse.coverageHookTitle')"
              class="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-start text-xs text-ink-muted transition-colors hover:bg-control-hover hover:text-ink"
              @click="
                emit('openCoverageSetup');
                close();
              "
            >
              <UiBaseIcon :path="mdiBookCheckOutline" size="14" />
              <span class="truncate">{{ t('mediaBrowse.coverageHookCta') }}</span>
            </button>
          </template>
        </template>
      </div>
    </div>
  </div>
</template>
