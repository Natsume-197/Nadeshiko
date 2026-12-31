<script setup lang="ts">
import { mdiStarOutline, mdiTrayArrowDown } from '@mdi/js';
import type { GivenAnswer } from '@brigadasos/nadeshiko-shared/studyApi';
import { answerText } from '~/utils/study';

/** One answer, as a line of the list of cards: how its card is going, its word, and what was answered. Its link opens the
 * card over the list. */
const props = defineProps<{ answer: GivenAnswer }>();
/** Its card is about to be opened. */
const emit = defineEmits<{ near: [] }>();

const { t, locale } = useI18n();
const route = useRoute();

const reading = computed(() => (props.answer.reading === props.answer.headword ? null : props.answer.reading));
const time = computed(() =>
  new Intl.DateTimeFormat(locale.value, { hour: 'numeric', minute: '2-digit' }).format(props.answer.at),
);
const near = useHoverIntent(() => emit('near'));
</script>

<template>
  <li class="given">
    <NuxtLink :to="{ query: { ...route.query, card: answer.key } }" class="given__link" :data-testid="`study-answer-${answer.id}`" v-on="near">
      <span class="given__dot"><StudyCardsDot :standing="answer.standing" /></span>
      <span class="given__word" lang="ja"><b>{{ answer.headword }}</b><small v-if="reading">{{ reading }}</small></span>
      <span class="given__meaning">{{ answer.meaning }}</span>
      <span class="given__answer" :class="{ 'is-failed': answer.rating === 1 }">
        <UiBaseIcon v-if="answer.origin !== 'web'" :path="answer.origin === 'anki' ? mdiStarOutline : mdiTrayArrowDown" w="w-3.5" h="h-3.5" :size="14" class="given__place" role="img" :aria-label="t(`study.cards.reviews.${answer.origin}`)" :title="t(`study.cards.reviews.${answer.origin}`)" />
        {{ t(answerText(answer.rating)) }}
      </span>
      <time class="given__when" :datetime="new Date(answer.at).toISOString()">{{ time }}</time>
    </NuxtLink>
  </li>
</template>

<style scoped>
.given {
  border-bottom: 1px solid var(--study-line);
}

.given:last-child {
  border-bottom: 0;
}

.given:hover {
  background: color-mix(in srgb, var(--ink) 3.5%, transparent);
}

.given__link {
  display: grid;
  min-height: 48px;
  grid-template-columns: 48px minmax(0, 1fr) minmax(0, 1.5fr) 120px 120px;
  align-items: center;
  padding-inline-end: 20px;
  font-size: 14px;
}

.given__link:focus-visible {
  outline-offset: -2px;
}

.given__dot {
  display: grid;
  place-items: center;
}

.given__word {
  display: flex;
  min-width: 0;
  align-items: baseline;
  padding-inline-end: 20px;
  white-space: nowrap;
}

.given__word b {
  min-width: 0;
  overflow: hidden;
  font-size: 18px;
  font-weight: 600;
  text-overflow: ellipsis;
}

.given__word small {
  min-width: 0;
  overflow: hidden;
  flex: 0 1000 auto;
  margin-inline-start: 10px;
  font-size: 13px;
  text-overflow: ellipsis;
  color: var(--ink-faint);
}

.given__meaning {
  overflow: hidden;
  padding-inline-end: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.given__answer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  white-space: nowrap;
}

.given__answer.is-failed {
  color: var(--study-learn);
}

.given__place {
  color: var(--ink-faint);
}

.given__when {
  font-variant-numeric: tabular-nums;
  text-align: end;
  white-space: nowrap;
  color: var(--ink-muted);
}

/* What it means goes under the word, and when it was under the answer. */
@media (max-width: 720px) {
  .given__link {
    grid-template-columns: 40px minmax(0, 1fr) auto;
    gap: 4px 0;
    padding: 12px 16px 13px 0;
  }

  .given__dot {
    grid-row: 1 / 3;
  }

  .given__meaning {
    grid-area: 2 / 2;
    color: var(--ink-muted);
  }

  .given__answer {
    grid-area: 1 / 3;
  }

  .given__when {
    grid-area: 2 / 3;
    font-size: 13px;
  }
}
</style>
