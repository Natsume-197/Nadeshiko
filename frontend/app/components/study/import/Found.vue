<script setup lang="ts">
import { IMPORT_MAX_CARDS, MAX_OWN_FILES_BYTES, type StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { formatBytes } from '~/utils/formatBytes';
import type { LeftBehind } from '~/utils/studyImport/cards';
import { isOnlyOurs, unitOf } from '~/utils/studyImport/found';
import { lengthText } from '~/utils/studyStats';
import { easyDayNames } from '~/utils/studyWorkload';

/** What an import brings and what stays behind, before the reader says yes. */
const props = defineProps<{
  one: StudyImport;
  /** What stayed behind in the file, when this tab read it. */
  left: Partial<Record<LeftBehind, number>>;
  /** They study here already, with settings of their own. */
  started: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ bring: [wanted: { settings: boolean; media: boolean }]; cancel: [] }>();

const { t, locale } = useI18n();
const { formatNumber, formatPercent } = useFormat();

/** More than anybody wants to meet in one day. */
const MANY = 100;

const found = computed(() => props.one.found);
const isNothing = computed(() => {
  if (!found.value) return true;
  const { words, back = 0, reviews, vocabulary, merged, texts = 0, looks = 0, pictures, sounds } = found.value;
  // With all its words here, our own backup still has how they had it set up.
  const settings = props.one.source === 'nadeshiko' ? merged : 0;
  return words + back + reviews + vocabulary + texts + looks + pictures + sounds + settings === 0;
});

// Before they say yes, My vocabulary is only named: a link would take them out of the import half way.
const say = (key: string, count: number) =>
  t(
    `study.import.${key}`,
    { count: formatNumber(count), limit: formatNumber(IMPORT_MAX_CARDS), vocabulary: t('study.import.found.yourVocabulary') },
    count,
  );

const lines = computed(() =>
  (['looks', 'scenes', 'notes', 'back', 'merged', 'texts', 'vocabulary', 'paused', 'unmarked', 'due'] as const).flatMap((what) => {
    if (isOnlyOurs(found.value, what)) return [];
    const count = found.value?.[what] ?? 0;
    // Without a review that they do not have, there is no history to join to theirs.
    const isUntouched = what === 'merged' && found.value?.reviews === 0;
    return count > 0 ? [say(`found.${isUntouched ? 'untouched' : what}`, count)] : [];
  }),
);

const out = computed(() => {
  const examples = found.value?.examples ?? [];
  const missing = (['unknown', 'ambiguous'] as const).map((why) => ({
    what: why,
    count: found.value?.[why] ?? 0,
    words: examples.filter((example) => example.why === why).map(({ word }) => word),
  }));
  const inFile = Object.entries(props.left).map(([what, count]) => ({ what, count, words: [] as string[] }));
  return [...missing, ...inFile].filter(({ count }) => count > 0);
});

/** Learning steps, kept in minutes, as anybody says them: "1 minute, 10 minutes, 1 day". */
const stepsText = (steps: readonly number[] = []) =>
  steps
    .map((minutes) => {
      if (minutes < 60) return lengthText(minutes, 'minute', locale.value);
      return minutes < 1440 ? lengthText(minutes / 60, 'hour', locale.value) : lengthText(minutes / 1440, 'day', locale.value);
    })
    .join(', ');

const withMedia = ref(true);
/** The pictures and sounds that the cards had there. */
const media = computed(() => {
  const { pictures = 0, sounds = 0, bytes = 0 } = found.value ?? {};
  return [
    ...(pictures > 0 ? [say('media.pictures', pictures)] : []),
    ...(sounds > 0 ? [say('media.sounds', sounds)] : []),
    // The open Anki does not say it.
    ...(bytes > 0 ? [formatBytes(bytes, locale.value)] : []),
  ];
});
const isMediaLarge = computed(() => (found.value?.bytes ?? 0) > MAX_OWN_FILES_BYTES);

const withSettings = ref(!props.started);
const settings = computed(() => {
  const { retention, newPerDay, dayStartHour, learningSteps, relearningSteps, longestWait, weekdayLoad, fsrs, weights } =
    props.one.settings ?? {};
  const named = (name: string, value: string | false | undefined) => (value ? [`${t(`study.settings.${name}`)}: ${value}`] : []);
  return [
    ...named('retention', retention !== undefined && formatPercent(retention)),
    ...named('newPerDay', newPerDay !== undefined && formatNumber(newPerDay)),
    ...named('dayStart', dayStartHour !== undefined && `${dayStartHour}:00`),
    ...named('learningSteps', stepsText(learningSteps)),
    ...named('relearningSteps', stepsText(relearningSteps)),
    ...named('longestWait', longestWait !== undefined && lengthText(longestWait, 'day', locale.value)),
    ...named('weekdays', easyDayNames(weekdayLoad ?? [], locale.value)),
    ...named('fsrs', fsrs && `FSRS-${fsrs}`),
    ...(weights ? [t('study.import.settings.weights')] : []),
  ];
});
</script>

<template>
  <div>
    <div class="import-found">
      <p v-if="isNothing" data-testid="study-import-nothing">{{ t(`study.import.found.${found?.merged ? 'here' : 'none'}`) }}</p>
      <template v-else-if="found">
        <!-- The words they study already can bring reviews too. -->
        <p v-if="found.words === 0 && found.reviews > 0">
          <b data-testid="study-import-words">{{ say('found.newReviews', found.reviews) }}</b>
        </p>
        <p v-else-if="found.words > 0">
          <b data-testid="study-import-words">{{ t(unitOf(found), { count: formatNumber(found.words) }, found.words) }}</b>
          <span data-testid="study-import-reviews">{{ found.reviews > 0 ? say('found.reviews', found.reviews) : t('study.import.found.noReviews') }}</span>
        </p>
        <ul v-if="lines.length > 0">
          <li v-for="line in lines" :key="line">{{ line }}</li>
        </ul>
        <p v-if="found.due > MANY" data-testid="study-import-many">{{ t('study.import.found.many') }}</p>
      </template>
    </div>

    <details v-if="out.length > 0" class="import-found__out" :open="isNothing && !found?.merged" data-testid="study-import-out">
      <summary>{{ t('study.import.out.title') }}</summary>
      <ul>
        <li v-for="{ what, count, words } in out" :key="what">
          {{ say(`out.${what}`, count) }}
          <small v-if="words.length > 0" class="nd-sentence-ja" lang="ja">{{ words.join('、') }}</small>
        </li>
      </ul>
    </details>

    <template v-if="!isNothing">
      <StudyLine v-if="media.length > 0" :name="t('study.import.media.bring')" :about="media.join(' · ')">
        <template v-if="isMediaLarge" #note><small>{{ t('study.import.media.large', { size: formatBytes(MAX_OWN_FILES_BYTES, locale) }) }}</small></template>
        <StudySwitch v-model="withMedia" :label="t('study.import.media.bring')" data-testid="study-import-media" />
      </StudyLine>
      <StudyLine v-if="settings.length > 0" :name="t('study.import.settings.use')" :about="settings.join(' · ')">
        <StudySwitch v-model="withSettings" :label="t('study.import.settings.use')" data-testid="study-import-settings" />
      </StudyLine>
    </template>

    <StudyImportFoot>
      <button type="button" class="nd-btn nd-study-btn" :disabled="busy" data-testid="study-import-cancel" @click="emit('cancel')">
        {{ t(isNothing ? 'study.close' : 'study.edit.cancel') }}
      </button>
      <button
        v-if="!isNothing"
        type="button"
        class="nd-btn-accent"
        :disabled="busy"
        data-testid="study-import-bring"
        @click="emit('bring', { settings: withSettings && settings.length > 0, media: withMedia && media.length > 0 })"
      >{{ t('study.import.found.bring') }}</button>
    </StudyImportFoot>
  </div>
</template>

<style scoped>
.import-found {
  display: grid;
  gap: 10px;
  padding: 0 20px 18px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.import-found b {
  margin-inline-end: 4px;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.import-found ul {
  display: grid;
  gap: 4px;
}

.import-found__out {
  border-top: 1px solid var(--study-line);
  font-size: 14px;
  line-height: 1.55;
}

.import-found__out > summary {
  min-height: 52px;
  padding: 15px 20px;
  cursor: pointer;
}

.import-found__out > summary:hover {
  background: var(--surface-hover);
}

.import-found__out > summary:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}

.import-found__out > ul {
  display: grid;
  gap: 10px;
  padding: 0 20px 16px;
  color: var(--ink-muted);
}

.import-found__out small {
  display: block;
  font-size: 13px;
  overflow-wrap: anywhere;
  color: var(--ink-faint);
}

@media (max-width: 640px) {
  .import-found {
    padding-inline: 16px;
  }

  .import-found__out > :is(summary, ul) {
    padding-inline: 16px;
  }

  .import-found__out ~ :deep(.study-line),
  .import-found ~ :deep(.study-line) {
    border-top: 1px solid var(--study-line);
  }
}
</style>
