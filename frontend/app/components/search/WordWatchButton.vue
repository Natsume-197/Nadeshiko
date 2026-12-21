<script setup lang="ts">
import { onClickOutside, onKeyStroke } from '@vueuse/core';
import { mdiBellOutline, mdiBellRing, mdiBellPlusOutline } from '@mdi/js';
import { useWordWatches, wordWatchErrorKey, type WordWatch, type WordWatchMatchMode, type WordWatchMode } from '~/composables/useWordWatches';
import { apiErrorStatus } from '~/utils/apiError';

/**
 * The word-alert button on a search (task 52). `FIRST` is the full-width card on an empty search ("Notify me when it
 * appears"); `NEW_SENTENCES` is the bell icon in the word entry that opens a short popover explaining what the alert
 * does before enabling or turning it off. Signed out, enabling opens sign-in.
 */
const props = withDefaults(
  defineProps<{
    query: string;
    mode: WordWatchMode;
    matchMode?: WordWatchMatchMode;
  }>(),
  { matchMode: 'WORD' },
);

const { t } = useI18n();
const { formatNumber } = useFormat();
const store = userStore();
const { openLoginModal } = useLoginModal();
const watches = useWordWatches();

const current = ref<WordWatch | null>(null);
const busy = ref(false);
const open = ref(false);
const root = ref<HTMLElement | null>(null);
/** Set after following a word the API calls very common: how many sentences it already has, for the warning line. */
const commonCount = ref<number | null>(null);

onClickOutside(root, () => {
  open.value = false;
});
onKeyStroke('Escape', () => {
  open.value = false;
});

const isOn = computed(() => current.value?.status === 'ACTIVE' && current.value.mode === props.mode);

async function loadState() {
  open.value = false;
  current.value = null;
  commonCount.value = null;
  if (!store.isLoggedIn || !props.query) return;
  try {
    current.value = await watches.check(props.query, props.matchMode);
  } catch {
    // Without the state the button still works: pressing it sets the alert.
  }
}

onMounted(loadState);
watch(() => [props.query, props.matchMode, store.isLoggedIn], loadState);

async function toggle() {
  if (!store.isLoggedIn) {
    open.value = false;
    openLoginModal('word_alert');
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    if (isOn.value && current.value) {
      await watches.remove(current.value.id);
      current.value = null;
      commonCount.value = null;
      open.value = false;
      return;
    }
    const result = await watches.set(props.query, props.mode, props.matchMode);
    current.value = result.watch;
    commonCount.value = result.commonWord ? result.sentenceCount : null;
    if (!result.commonWord) open.value = false;
    usePostHog()?.capture('word_alert_set', { mode: props.mode, match_mode: props.matchMode });
  } catch (caught) {
    useToastError(t(wordWatchErrorKey(apiErrorStatus(caught), props.mode)));
  } finally {
    busy.value = false;
  }
}

const label = computed(() => {
  if (props.mode === 'FIRST') return isOn.value ? t('notifications.watch.notifyOn') : t('notifications.watch.notify');
  return isOn.value ? t('notifications.watch.following') : t('notifications.watch.follow');
});
</script>

<template>
  <div v-if="mode === 'FIRST'" class="mt-6 w-full" data-testid="word-watch-card">
    <button
      type="button"
      class="flex w-full items-center gap-3.5 rounded-xl bg-surface px-5 py-4 text-left transition-colors hover:bg-surface-hover disabled:opacity-60"
      :aria-pressed="isOn"
      :disabled="busy"
      data-testid="word-watch-button"
      @click="toggle"
    >
      <UiBaseIcon
        :path="isOn ? mdiBellRing : mdiBellPlusOutline"
        :size="26"
        w="w-[26px]"
        h="h-[26px]"
        class="shrink-0 text-brand"
        aria-hidden="true"
      />
      <span class="text-sm font-semibold text-ink">{{ label }}</span>
    </button>
  </div>

  <span v-else ref="root" class="word-watch-chip-wrap">
    <button
      type="button"
      class="word-watch-chip"
      :class="{ 'is-on': isOn, 'is-open': open }"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="label"
      :title="label"
      data-testid="word-watch-button"
      @click.stop="open = !open"
    >
      <UiBaseIcon :path="isOn ? mdiBellRing : mdiBellOutline" :size="16" w="w-[16px]" h="h-[16px]" aria-hidden="true" />
      <span class="sr-only">{{ label }}</span>
    </button>

    <div
      v-if="open"
      class="word-watch-popover"
      role="dialog"
      :aria-label="$t('notifications.watch.popoverTitle')"
      data-testid="word-watch-popover"
    >
      <div class="word-watch-popover__title">{{ $t('notifications.watch.popoverTitle') }}</div>
      <p class="word-watch-popover__desc">
        {{
          isOn
            ? $t('notifications.watch.popoverActive', { word: query })
            : $t('notifications.watch.popoverDescription', { word: query })
        }}
      </p>
      <p v-if="commonCount" class="word-watch-common" role="status">
        {{ $t('notifications.watch.commonWarning', { word: query, count: formatNumber(commonCount) }) }}
      </p>
      <button
        type="button"
        class="word-watch-popover__action"
        :class="{ 'is-active': isOn }"
        :disabled="busy"
        data-testid="word-watch-action"
        @click.stop="toggle"
      >
        <UiBaseIcon :path="isOn ? mdiBellRing : mdiBellOutline" :size="15" w="w-[15px]" h="h-[15px]" aria-hidden="true" />
        <span>{{ isOn ? $t('notifications.watch.disable') : $t('notifications.watch.enable') }}</span>
      </button>
    </div>
  </span>
</template>

<style scoped>
.word-watch-chip-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

/* Same bare 32px icon button as the word-state and header action buttons beside it. */
.word-watch-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  cursor: pointer;
  background: transparent;
  color: var(--ink-faint);
  transition: background-color 0.12s ease, color 0.12s ease;
}

.word-watch-chip:hover,
.word-watch-chip:focus-visible,
.word-watch-chip.is-open {
  background: var(--surface-lift);
  color: var(--ink);
}

.word-watch-chip.is-on {
  color: var(--accent-soft);
}

.word-watch-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 40;
  width: 248px;
  padding: 10px 12px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.35);
}

.word-watch-popover__title {
  padding-bottom: 8px;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  margin-bottom: 8px;
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ink-faint);
}

.word-watch-popover__desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--ink-muted);
}

.word-watch-popover__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  margin-top: 10px;
  padding: 7px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: rgb(var(--c-brand));
  color: rgb(var(--c-white));
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.word-watch-popover__action:disabled {
  opacity: 0.6;
  cursor: default;
}

.word-watch-popover__action:hover:not(:disabled) {
  background: rgb(var(--c-brand-hover));
}

.word-watch-popover__action.is-active {
  border-color: var(--line);
  background: transparent;
  color: var(--ink);
}

.word-watch-popover__action.is-active:hover:not(:disabled) {
  background: var(--surface-hover);
}

.word-watch-common {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--accent-soft);
}
</style>
