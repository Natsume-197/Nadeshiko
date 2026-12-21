<script setup lang="ts">
import { mdiBellOutline, mdiBellPlusOutline, mdiBellRing, mdiClose } from '@mdi/js';
import { useWordWatches, wordWatchErrorKey, type WordWatch, type WordWatchMatchMode, type WordWatchMode } from '~/composables/useWordWatches';
import { apiErrorStatus } from '~/utils/apiError';

/**
 * The word-alert button on a search (task 52). `FIRST` is the full-width card on an empty search ("Notify me when it
 * appears"); `NEW_SENTENCES` is the bell icon in the word entry that opens a modal explaining what the alert does
 * before enabling or turning it off. Signed out, enabling opens sign-in.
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
/** Set after following a word the API calls very common: how many sentences it already has, for the warning line. */
const commonCount = ref<number | null>(null);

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

  <span v-else class="word-watch-chip-wrap">
    <button
      type="button"
      class="word-watch-chip"
      :class="{ 'is-on': isOn, 'is-open': open }"
      :aria-expanded="open"
      aria-haspopup="dialog"
      :aria-label="label"
      :title="label"
      data-testid="word-watch-button"
      @click.stop="open = true"
    >
      <UiBaseIcon :path="isOn ? mdiBellRing : mdiBellOutline" :size="16" w="w-[16px]" h="h-[16px]" aria-hidden="true" />
      <span class="sr-only">{{ label }}</span>
    </button>

    <CommonBaseModal
      :open="open"
      z-index-class="z-70"
      overlay-class="items-end justify-center sm:items-center bg-fixed-scrim/60"
      panel-class="w-full max-w-md flex flex-col bg-background border border-hairline shadow-sm rounded-t-xl sm:rounded-xl"
      labelledby="nd-word-watch-modal-title"
      data-testid="word-watch-modal"
      @close="open = false"
    >
      <div class="nd-modal-header">
        <h2 id="nd-word-watch-modal-title" class="inline-flex items-center gap-1.5 font-bold text-ink">
          <UiBaseIcon
            :path="isOn ? mdiBellRing : mdiBellOutline"
            w="w-4"
            h="h-4"
            :size="18"
            class="text-brand"
            aria-hidden="true"
          />
          <span>{{ $t('notifications.watch.popoverTitle') }}</span>
        </h2>
        <button
          type="button"
          class="inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-faint transition hover:bg-lift hover:text-ink"
          :aria-label="$t('common.close')"
          @click="open = false"
        >
          <UiBaseIcon :path="mdiClose" :size="18" aria-hidden="true" />
        </button>
      </div>

      <div class="flex flex-col gap-4 p-5">
        <p class="text-sm leading-relaxed text-ink-muted">
          {{
            isOn
              ? $t('notifications.watch.popoverActive', { word: query })
              : $t('notifications.watch.popoverDescription', { word: query })
          }}
        </p>

        <p
          v-if="commonCount"
          class="rounded-lg border border-brand/25 bg-brand/10 px-3.5 py-2.5 text-xs leading-relaxed text-ink"
          role="status"
        >
          {{ $t('notifications.watch.commonWarning', { word: query, count: formatNumber(commonCount) }) }}
        </p>

        <div class="flex justify-end gap-2 pt-1">
          <button type="button" class="nd-btn" @click="open = false">
            {{ commonCount ? $t('common.close') : $t('common.cancel') }}
          </button>

          <button
            type="button"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-semibold transition disabled:pointer-events-none disabled:opacity-50"
            :class="
              isOn
                ? 'border border-hairline bg-transparent text-ink hover:bg-lift'
                : 'bg-brand text-fixed-white hover:bg-brand-hover'
            "
            :disabled="busy"
            data-testid="word-watch-action"
            @click="toggle"
          >
            <UiBaseIcon :path="isOn ? mdiBellRing : mdiBellOutline" w="w-4" h="h-4" :size="16" aria-hidden="true" />
            <span>{{ isOn ? $t('notifications.watch.disable') : $t('notifications.watch.enable') }}</span>
          </button>
        </div>
      </div>
    </CommonBaseModal>
  </span>
</template>

<style scoped>
.word-watch-chip-wrap {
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
</style>
