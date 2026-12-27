<script setup lang="ts">
import type { AskAnki } from '~/utils/studyImport/ankiLive';
import { isRefusal } from '~/utils/studyImport/ankiRefusal';
import { APP_NAMES } from '~/utils/studyImport/apps';
import { formatBytes } from '~/utils/formatBytes';
import { liveFiles } from '~/utils/studyImport/ownFiles';
import { openPackageFiles } from '~/utils/studyImport/reading';

/** The pictures and sounds of the reader's cards that never came: why, and how to bring them now. */
const props = defineProps<{ openAnki: () => Promise<AskAnki> }>();

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const { here, sending, problem, finish, forget } = useStudyFiles();

const missing = computed(() => here.value?.missing ?? 0);
const input = useTemplateRef<HTMLInputElement>('input');
const { pick } = useFilePick((file) => void finish(() => openPackageFiles(file)));
const canAsk = useCanAskAnki();
const ask = () => finish(async () => liveFiles(await props.openAnki()));
</script>

<template>
  <section v-if="missing > 0 && !sending" class="nd-study-box import-missing" :aria-label="t('study.import.media.title')" data-testid="study-import-missing">
    <p class="import-missing__title">{{ t('study.import.media.missing', { count: formatNumber(missing) }, missing) }}</p>
    <StudyImportProblem v-if="problem && isRefusal(problem)" :problem="problem" :app="APP_NAMES.anki" @file="input?.click()" />
    <p v-else :role="problem ? 'alert' : undefined">{{ t(`study.import.media.${problem ?? 'again'}`, { size: formatBytes(here?.bytes ?? 0, locale) }) }}</p>
    <div class="import-missing__actions">
      <label v-if="problem !== 'full'">
        <input ref="input" type="file" class="sr-only" data-testid="study-import-missing-file" @change="pick" />
        <span class="nd-btn-accent">{{ t('study.import.file.choose') }}</span>
      </label>
      <button v-if="canAsk && problem !== 'full'" type="button" class="nd-btn nd-study-btn" data-testid="study-import-missing-live" @click="ask">
        {{ t('study.import.live.button') }}
      </button>
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-import-missing-leave" @click="forget">{{ t('study.import.media.leave') }}</button>
    </div>
  </section>
</template>

<style scoped>
.import-missing {
  display: grid;
  gap: 6px;
  margin-top: 20px;
  padding: 16px 20px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.import-missing__title {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.import-missing__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 8px;
}

.import-missing__actions > button,
.import-missing__actions span {
  height: 36px;
  padding-inline: 16px;
  border-radius: 8px;
  font-size: 14px;
}

.import-missing__actions > label {
  cursor: pointer;
}

.import-missing__actions > label:has(:focus-visible) > span {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

@media (max-width: 640px) {
  .import-missing {
    padding-inline: 16px;
  }
}
</style>
