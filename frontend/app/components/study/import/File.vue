<script setup lang="ts">
import { mdiOpenInNew } from '@mdi/js';
import type { ImportSource } from '@brigadasos/nadeshiko-shared/studyImport';
import type { ImportProblem } from '~/composables/useStudyImport';
import { isRefusal } from '~/utils/studyImport/ankiRefusal';
import { APP_NAMES, EXPORT_PAGES } from '~/utils/studyImport/apps';
import { readJitenWeights } from '~/utils/studyImport/jiten';

/** How to get the file of an app, and where to put it. */
const props = defineProps<{ source: ImportSource; problem: ImportProblem | null; /** A deck of Anki that someone else made. */ downloaded?: boolean }>();
const emit = defineEmits<{ file: [file: File, weights?: number[]]; anki: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();

const app = computed(() => APP_NAMES[props.source]);
const exportPage = computed(() => EXPORT_PAGES[props.source]);
/** Phones do not know the files of Anki by their ending, and would not let the reader choose one. */
const accept = computed(() => (props.source === 'anki' ? undefined : '.json,application/json'));

const canAsk = useCanAskAnki();
/** Our add-on answers from anywhere. */
const { names } = useAnkiAddon();
/** The deck that takes the reviews back to Anki, which a file does not. */
const { isOffered } = useKnownAnkiDeck();

const pasted = ref('');
const weights = computed(() => (pasted.value.trim() ? readJitenWeights(pasted.value) : null));
const aboutWeights = computed(() => {
  if (weights.value === null) return '';
  return t(`study.import.weights.${typeof weights.value === 'string' ? weights.value : 'ready'}`);
});

const drop = useTemplateRef<{ choose: () => void }>('drop');
const take = (file: File) =>
  emit('file', file, props.source === 'jiten' && Array.isArray(weights.value) ? weights.value : undefined);
</script>

<template>
  <div class="import-file">
    <template v-if="source === 'anki' && names && !downloaded">
      <StudyImportConnectedAnki />
      <p>{{ t('study.import.live.orFile') }}</p>
    </template>
    <p v-if="downloaded" data-testid="study-import-about-downloaded">{{ t('study.import.downloaded.about') }}</p>
    <ol v-else>
      <li>
        {{ t(`study.import.how.${source}1`) }}
        <a v-if="exportPage" :href="exportPage" target="_blank" rel="noopener noreferrer" class="import-file__link">
          {{ t('study.import.file.open', { app }) }}<UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" :size="14" />
        </a>
        <NuxtLink v-else-if="source === 'nadeshiko'" :to="localePath('/study/settings#data')" class="import-file__link">
          {{ t('study.import.file.open', { app: t('study.settings.title') }) }}
        </NuxtLink>
      </li>
      <li>{{ t(`study.import.how.${source}2`) }}</li>
      <li>{{ t('study.import.how.last') }}</li>
    </ol>
    <p v-if="source === 'jpdb'">{{ t('study.import.how.jpdbNote') }}</p>

    <details v-if="source === 'jiten'">
      <summary>{{ t('study.import.weights.title') }}</summary>
      <p id="study-import-weights-about">{{ t('study.import.weights.about') }}</p>
      <textarea
        v-model="pasted"
        class="nd-input"
        rows="3"
        spellcheck="false"
        autocomplete="off"
        :aria-label="t('study.import.weights.title')"
        aria-describedby="study-import-weights-about study-import-weights-state"
        data-testid="study-import-weights"
      />
      <p id="study-import-weights-state" role="status">{{ aboutWeights }}</p>
    </details>

    <StudyNewDrop ref="drop" :title="t('study.import.file.choose')" :about="t('study.import.file.drop')" :accept="accept" test-id="study-import-file" @file="take" />
    <StudyImportProblem v-if="problem && !isRefusal(problem)" :problem="problem" :app="app" :downloaded="downloaded" />
    <p v-if="source === 'anki' && !downloaded" data-testid="study-import-copy">
      {{ t('study.import.copy') }}
      <NuxtLink v-if="isOffered" :to="localePath('/study#anki')" class="import-file__link">{{ t('study.import.both') }}</NuxtLink>
    </p>
    <p>{{ t('study.import.file.private') }}</p>

    <section v-if="source === 'anki' && canAsk && !downloaded" class="import-file__live">
      <div>
        <h3>{{ t('study.import.live.title') }}</h3>
        <p>{{ t('study.import.live.about') }}</p>
      </div>
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-import-live" @click="emit('anki')">{{ t('study.import.live.button') }}</button>
      <StudyImportProblem v-if="problem && isRefusal(problem)" :problem="problem" :app="app" class="import-file__refusal" @file="drop?.choose()" />
    </section>
  </div>
</template>

<style scoped>
.import-file {
  display: grid;
  gap: 16px;
  padding: 0 20px 20px;
  font-size: 14px;
  line-height: 1.55;
}

.import-file > * {
  min-width: 0;
}

.import-file > ol {
  display: grid;
  gap: 12px;
  counter-reset: step;
}

.import-file li {
  position: relative;
  padding-inline-start: 36px;
  counter-increment: step;
}

.import-file li::before {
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

.import-file__link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.import-file p {
  max-width: 74ch;
  color: var(--ink-muted);
}

.import-file > details {
  border-block: 1px solid var(--study-line);
}

.import-file summary {
  min-height: 44px;
  padding-block: 11px;
  cursor: pointer;
}

.import-file > details > :not(summary) {
  margin-bottom: 12px;
}

.import-file textarea {
  width: 100%;
  height: auto;
  padding: 10px 12px;
  font-family: ui-monospace, monospace;
  font-size: 16px;
}

.import-file > :deep(.drop) {
  min-height: 150px;
}

/* Nothing can be dropped with a finger. */
@media (hover: none) {
  .import-file > :deep(.drop small) {
    display: none;
  }
}

.import-file__live {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
  padding-top: 16px;
  border-top: 1px solid var(--study-line);
}

.import-file__live > div:first-child {
  min-width: 220px;
  flex: 1;
}

.import-file__live > button {
  height: 36px;
  padding-inline: 16px;
  border-radius: 8px;
}

.import-file__live h3 {
  font-size: 15px;
  font-weight: 600;
}

.import-file__refusal {
  width: 100%;
}

@media (max-width: 640px) {
  .import-file {
    padding-inline: 16px;
  }
}
</style>
