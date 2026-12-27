<script setup lang="ts">
import { mdiContentCopy, mdiDownload } from '@mdi/js';
import { OLDEST_ANKI } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { copyToClipboard } from '~/utils/media';

/** How an Anki is connected, from nothing. */
const { t } = useI18n();
const { place } = useAnkiAddon();
/** Its number in AnkiWeb, or else its file. */
const isCode = /^\d+$/.test(place);
</script>

<template>
  <ol class="anki-steps" data-testid="anki-steps">
    <li>
      {{ t(isCode ? 'ankiAddon.steps.code' : 'ankiAddon.steps.file', { version: OLDEST_ANKI }) }}
      <span v-if="isCode" class="anki-steps__get">
        <code>{{ place }}</code>
        <button type="button" class="nd-btn nd-btn-sm" data-testid="anki-addon-copy" @click="copyToClipboard(place)">
          <UiBaseIcon :path="mdiContentCopy" size="15" />{{ t('vocabulary.ankiDetect.copy') }}
        </button>
      </span>
      <a v-else :href="place" class="nd-btn nd-btn-sm anki-steps__get" download>
        <UiBaseIcon :path="mdiDownload" size="16" />{{ t('ankiAddon.steps.download') }}
      </a>
    </li>
    <li>{{ t('ankiAddon.steps.connect') }}</li>
    <li>{{ t('ankiAddon.steps.confirm') }}</li>
  </ol>
</template>

<style scoped>
.anki-steps {
  display: flex;
  max-width: 72ch;
  flex-direction: column;
  gap: 14px;
  font-size: 14px;
  line-height: 1.55;
  counter-reset: step;
}

.anki-steps li {
  position: relative;
  padding-inline-start: 36px;
  counter-increment: step;
}

.anki-steps li::before {
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: 0;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 50%;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  color: var(--ink-muted);
  content: counter(step);
}

.anki-steps__get {
  display: flex;
  width: fit-content;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
}

.anki-steps__get code {
  font-size: 16px;
  user-select: all;
}
</style>
