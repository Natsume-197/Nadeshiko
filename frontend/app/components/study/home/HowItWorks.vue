<script setup lang="ts">
import {
  newSchedule,
  previewReviews,
  RATING_FAILED,
  RATING_KNEW,
} from '@brigadasos/nadeshiko-shared/study';
import { formatWait, type StudySettings } from '~/utils/study';
import { decksAhead } from '~/utils/studyAhead/day';
import { STUDY_EXAMPLE } from '~/utils/studyExample';

/** How a word is learned, in three cards that follow one another: the question, the answer, and when it comes back, with
 * the waits that a new word would really have. */
const props = defineProps<{ settings: StudySettings; only?: number }>();

const { t, locale } = useI18n();
const { word, picture, pictures } = STUDY_EXAMPLE;

const now = Date.now();
const waits = computed(() => {
  const [deck] = decksAhead(props.settings, []);
  const after = deck && previewReviews(newSchedule(now), now, { rules: deck.rules, seed: word });
  const hasFour = props.settings.options.buttons === 4;
  return [
    { id: 'good', name: t(hasFour ? 'study.review.good' : 'study.review.knew'), rating: RATING_KNEW } as const,
    { id: 'bad', name: t(hasFour ? 'study.review.again' : 'study.review.failed'), rating: RATING_FAILED } as const,
  ].map(({ id, name, rating }) => ({ id, name, wait: after ? formatWait(after[rating], now, locale.value) : '' }));
});
const steps = ['see', 'say', 'back'] as const;
</script>

<template>
  <StudyHomeThreeCards v-slot="{ step }" :steps="steps" texts="study.firstSteps.how" :only="only" data-testid="study-how">
    <b v-if="step === 'see'" class="how__word is-alone" lang="ja">{{ word }}</b>
    <template v-else-if="step === 'say'">
      <span class="how__picture"><img :src="picture" :srcset="pictures" sizes="(max-width: 640px) 150px, 340px" alt="" draggable="false" /></span>
      <span class="how__answer">
        <b class="how__word" lang="ja">{{ word }}</b>
        <span class="how__meaning">{{ t('study.firstSteps.exampleMeaning') }}</span>
      </span>
    </template>
    <template v-else>
      <span v-for="{ id, name, wait } in waits" :key="id" class="how__half"><b :class="`is-${id}`">{{ wait }}</b><small>{{ name }}</small></span>
    </template>
  </StudyHomeThreeCards>
</template>

<style scoped>
.how__word {
  max-width: 100%;
  overflow: hidden;
  font-size: clamp(22px, 12cqh, 46px);
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.how__word.is-alone {
  margin: auto;
  padding-inline: 8px;
  font-size: clamp(32px, 26cqh, 104px);
}

.how__picture {
  overflow: hidden;
  height: 54%;
  flex-shrink: 0;
}

.how__picture img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
}

.how__answer {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding-inline: 10px;
}

.how__meaning {
  max-width: 100%;
  overflow: hidden;
  font-size: clamp(14px, 5.5cqh, 20px);
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-muted);
}
</style>
