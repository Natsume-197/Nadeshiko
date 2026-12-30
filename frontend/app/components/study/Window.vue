<script setup lang="ts">
import { mdiArrowLeft, mdiClose } from '@mdi/js';

/** A window of the study pages: its name, what it holds and, at its foot, what ends it. On a phone it is a sheet, which the
 * finger can pull down. */
const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    /** What it is of, when its title only says where the reader is. */
    label?: string;
    /** For a question, a list, some settings, a wall of covers or all there is to say of a card. */
    size?: 'small' | 'list' | 'form' | 'wide' | 'card';
    /** There is a step before this one. */
    back?: boolean;
  }>(),
  { size: 'form', label: undefined },
);
const emit = defineEmits<{ close: []; back: [] }>();

defineOptions({ inheritAttrs: false });

const { t } = useI18n();
const id = useId();
const isPhone = usePhone();

const heading = useTemplateRef<HTMLElement>('heading');
const body = useTemplateRef<HTMLElement>('body');
// What had the focus goes away with its step, and the next one begins at its title.
watch(
  () => [props.title, props.back],
  () => {
    if (!props.open) return;
    if (body.value) body.value.scrollTop = 0;
    if (document.activeElement === document.body) heading.value?.focus({ preventScroll: true });
  },
  { flush: 'post' },
);
</script>

<template>
  <CommonBaseModal
    :open="open"
    :label="label"
    :labelledby="label ? undefined : id"
    :transition="isPhone ? 'nd-sheet' : 'nd-modal'"
    overlay-class="items-center justify-center bg-fixed-scrim/60 sm:p-5"
    :panel-class="`study-window is-${size}`"
    v-bind="$attrs"
    @close="emit('close')"
  >
    <header data-sheet-drag class="study-window__head">
      <button v-if="back" type="button" class="nd-study-icon study-window__back" :aria-label="t('study.window.back')" :title="t('study.window.back')" data-testid="study-window-back" @click="emit('back')">
        <UiBaseIcon :path="mdiArrowLeft" w="w-5" h="h-5" :size="20" />
      </button>
      <h2 :id="id" ref="heading" tabindex="-1">{{ title }}</h2>
      <slot name="side" />
      <button type="button" class="nd-study-icon" :aria-label="t('study.close')" :title="t('study.close')" data-testid="study-window-close" @click="emit('close')">
        <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" :size="20" />
      </button>
    </header>
    <div ref="body" class="study-window__body"><slot /></div>
    <!-- In sight however far down its body they are. -->
    <div v-if="$slots.note" class="study-window__note"><slot name="note" /></div>
    <footer v-if="$slots.foot" class="study-window__foot"><slot name="foot" /></footer>
  </CommonBaseModal>
</template>

<!-- The window is drawn by another component, at the end of the page. -->
<style>
.study-window {
  --progress-color: var(--study-due);
  display: flex;
  width: 100%;
  max-height: calc(100dvh - 40px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--study-panel);
  box-shadow: 0 24px 64px rgb(0 0 0 / 0.4);
  color: var(--ink);
}

.study-window.is-small {
  max-width: 480px;
}

.study-window.is-list {
  max-width: 560px;
}

.study-window.is-form {
  max-width: 680px;
  max-height: min(820px, 100dvh - 40px);
}

.study-window.is-wide {
  height: min(640px, 100dvh - 40px);
  max-width: 920px;
}

/* The panels it holds are on the colour of the page. */
.study-window.is-card {
  height: min(780px, 100dvh - 40px);
  max-width: 640px;
  background: var(--background);
}

.study-window.is-card .study-window__head {
  min-height: 52px;
  padding-inline: 20px 12px;
  gap: 4px;
}

.study-window.is-card .study-window__head h2 {
  font-size: 13px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.study-window.is-card .study-window__body {
  padding: 16px;
}

@media (min-width: 861px) {
  .study-window.is-card:not(.is-one) {
    max-width: 1040px;
  }
}

.study-window__head {
  display: flex;
  min-height: 60px;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  padding: 8px 14px 8px 24px;
  border-bottom: 1px solid var(--study-line);
}

.study-window__back {
  margin-inline-start: -10px;
}

.study-window__head h2 {
  min-width: 0;
  flex: 1;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.study-window__head h2:focus {
  outline: none;
}

.study-window__body {
  min-height: 0;
  flex: 1;
  padding: 24px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.study-window__note {
  flex-shrink: 0;
  padding: 0 24px 16px;
}

.study-window__foot {
  display: flex;
  min-height: 64px;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 11px 24px;
  border-top: 1px solid var(--study-line);
  font-size: 14px;
}

.study-window__foot > :is(.nd-btn, .nd-btn-accent) {
  min-width: 112px;
  height: 40px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
}

.study-window__foot > .nd-btn-accent:disabled {
  background: var(--study-track);
  color: var(--ink-faint);
  opacity: 1;
}

@media (max-width: 640px) {
  .study-window.study-window {
    height: auto;
    max-width: none;
    max-height: 92dvh;
    border: 0;
    border-radius: 20px 20px 0 0;
    background: var(--background);
    /* In the dark, what is behind it has the same colour. */
    box-shadow: 0 -1px light-dark(transparent, rgb(255 255 255 / 0.1));
  }

  .study-window__head {
    min-height: 48px;
    padding: 4px 10px 8px 16px;
    border-bottom: 0;
  }

  .study-window__head h2 {
    font-size: 18px;
  }

  .study-window.is-card {
    height: 92dvh;
  }

  .study-window.is-card .study-window__head {
    padding-inline: 20px 10px;
  }

  .study-window.is-card .study-window__body {
    padding: 0 0 max(28px, env(safe-area-inset-bottom));
  }

  .study-window__body {
    padding: 4px 16px 24px;
  }

  .study-window__note {
    padding: 0 16px 12px;
  }

  .study-window__foot {
    padding: 12px 16px max(20px, env(safe-area-inset-bottom));
  }

  .study-window__foot > :is(.nd-btn, .nd-btn-accent) {
    height: 44px;
  }

  /* With nothing beside them, they are as wide as the sheet. */
  .study-window__foot:not(:has(> :not(.nd-btn, .nd-btn-accent))) > * {
    flex: 1;
  }
}
</style>
