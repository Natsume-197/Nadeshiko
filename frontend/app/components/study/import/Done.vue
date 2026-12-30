<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';
import type { StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { isOnlyOurs, unitOf } from '~/utils/studyImport/found';
import { vocabularyPath } from '~/utils/vocabularyDoor';

/** How an import ended: in, taken back, or stopped half way. */
defineProps<{ one: StudyImport; busy: boolean }>();
const emit = defineEmits<{ undo: []; more: []; goOn: []; cancel: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
</script>

<template>
  <div>
    <template v-if="one.status === 'done' && one.found">
      <div class="import-done">
        <p v-if="one.found.words > 0">
          <b>{{ t(unitOf(one.found), { count: formatNumber(one.found.words) }, one.found.words) }}</b>
          {{ one.found.reviews > 0 ? t('study.import.found.reviews', { count: formatNumber(one.found.reviews) }, one.found.reviews) : '' }}
        </p>
        <p v-else-if="one.found.reviews > 0">
          <b>{{ t('study.import.found.newReviews', { count: formatNumber(one.found.reviews) }, one.found.reviews) }}</b>
        </p>
        <template v-for="what in ['looks', 'scenes', 'notes', 'back', 'texts'] as const" :key="what">
          <p v-if="one.found[what] && !isOnlyOurs(one.found, what)">{{ t(`study.import.found.${what}`, { count: formatNumber(one.found[what]) }, one.found[what]) }}</p>
        </template>
        <!-- The words that need no card are in My vocabulary now, one click away. -->
        <i18n-t v-if="one.found.vocabulary" keypath="study.import.found.vocabulary" :plural="one.found.vocabulary" tag="p" scope="global">
          <template #count>{{ formatNumber(one.found.vocabulary) }}</template>
          <template #vocabulary>
            <NuxtLink :to="localePath(vocabularyPath('import'))" data-testid="study-import-vocabulary">{{ t('study.import.found.yourVocabulary') }}</NuxtLink>
          </template>
        </i18n-t>
      </div>
      <StudyImportFoot>
        <button type="button" class="nd-btn nd-study-btn" :disabled="busy" data-testid="study-import-undo" @click="emit('undo')">{{ t('study.review.undo') }}</button>
        <NuxtLink :to="localePath('/study/cards')" class="nd-btn nd-study-btn">{{ t('study.import.done.cards') }}</NuxtLink>
        <NuxtLink :to="localePath('/study')" class="nd-btn-accent" data-testid="study-import-start">{{ t('study.import.done.start') }}</NuxtLink>
      </StudyImportFoot>
    </template>
    <StudyImportFoot v-else-if="one.status === 'failed'">
      <!-- With something found, part of it may be in already. -->
      <button v-if="one.found" type="button" class="nd-btn nd-study-btn" :disabled="busy" data-testid="study-import-undo" @click="emit('undo')">{{ t('study.review.undo') }}</button>
      <button v-else type="button" class="nd-btn nd-study-btn" :disabled="busy" data-testid="study-import-cancel" @click="emit('cancel')">{{ t('study.edit.cancel') }}</button>
      <button type="button" class="nd-btn-accent" :disabled="busy" data-testid="study-import-go-on" @click="emit('goOn')">{{ t('study.import.goOn') }}</button>
    </StudyImportFoot>
    <button v-if="one.status !== 'failed'" type="button" class="import-done__more" data-testid="study-import-more" @click="emit('more')">
      {{ t('study.import.done.more') }}<UiBaseIcon :path="mdiChevronRight" w="w-5" h="h-5" :size="20" />
    </button>
  </div>
</template>

<style scoped>
.import-done {
  display: grid;
  gap: 4px;
  padding: 0 20px 18px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.import-done a {
  color: var(--ink);
  text-decoration: underline;
  text-decoration-color: var(--ink-faint);
  text-underline-offset: 3px;
}

.import-done b {
  margin-inline-end: 4px;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.import-done__more {
  display: flex;
  width: 100%;
  min-height: 52px;
  align-items: center;
  justify-content: space-between;
  padding-inline: 20px 14px;
  border-top: 1px solid var(--study-line);
  font-size: 14px;
  text-align: start;
  color: var(--ink-muted);
}

.import-done__more:hover {
  background: var(--surface-hover);
  color: var(--ink);
}

.import-done__more:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}

@media (max-width: 640px) {
  .import-done {
    padding-inline: 16px;
  }

  .import-done__more {
    padding-inline-start: 16px;
  }
}
</style>
