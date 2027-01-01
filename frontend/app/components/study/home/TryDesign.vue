<script setup lang="ts">
import { type CardsLeft, newSchedule, previewReviews, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import { CARD_TEMPLATES, type CardTemplateId } from '#shared/utils/cardTemplates';
import { formatWait, type StudySettings, soundsOf } from '~/utils/study';
import { decksAhead } from '~/utils/studyAhead/day';
import { STUDY_EXAMPLE } from '~/utils/studyExample';
import { studyExampleCard } from '~/utils/studyExampleCard';

/** A review to play with, in the design that is chosen: the question, the answer with its sound, and the buttons with
 * their real waits. Nothing of it is saved, and the card comes back as often as they want. */
const props = defineProps<{
  design: CardTemplateId;
  templates: readonly CardTemplateId[];
  settings: StudySettings;
}>();
/** The ones that could not be drawn. One that only takes long is taken back once it is. */
const emit = defineEmits<{ failed: [designs: readonly string[]] }>();

const LEFT: CardsLeft = { fresh: 1, learning: 0, reviews: 0 };

const { t, locale } = useI18n();
const { play } = useSceneAudio();
const card = computed(() => studyExampleCard(t('study.firstSteps.exampleMeaning')));
const now = Date.now();
const previews = computed(() => {
  const [deck] = decksAhead(props.settings, []);
  return deck ? previewReviews(newSchedule(now), now, { rules: deck.rules, seed: STUDY_EXAMPLE.word }) : null;
});

const revealed = ref(false);
/** When the card that they have just answered would come back. */
const wait = ref<string | null>(null);
/** The answer shows, and then pressing the card says it again. */
function press() {
  revealed.value = true;
  play(soundsOf(card.value, 'back', props.settings.options));
}
function answer(rating: StudyRating) {
  wait.value = previews.value && formatWait(previews.value[rating], now, locale.value);
  revealed.value = false;
}

const failed = ref<readonly string[]>([]);
watch(failed, (designs) => emit('failed', designs));
/** Ours goes in its place, as in a review. */
const isOurs = computed(() => failed.value.includes(props.design));
</script>

<template>
  <div class="try">
    <div class="try__head">
      <div class="try__about">
        <slot name="title" />
      <p class="try__says" role="status" data-testid="study-try-says">{{ wait ? t('study.firstSteps.tryAnswered', { wait }) : t('study.firstSteps.tryAbout') }}</p>
      </div>
      <slot />
    </div>
    <div class="try__card">
      <div v-show="isOurs" class="try__ours">
        <StudySettingsSampleSide :card="card" :look="settings.options" :back="revealed" />
      </div>
      <div v-for="id in templates" :key="id" class="try__drawn" :class="{ 'is-on': design === id && !isOurs }" :data-testid="`study-first-sample-${id}`">
        <StudySettingsSampleFrame :template="id" :card="card" :look="settings.options" :back="revealed" :label="CARD_TEMPLATES[id].name" live :inert="design !== id || undefined" @play="play" @shown="failed = failed.filter((one) => one !== id)" @failed="failed = [...failed, id]" />
      </div>
      <!-- The buttons under it do the same for the keyboard. The answer of the others is theirs to press. -->
      <button v-if="!revealed || isOurs" type="button" class="try__press" tabindex="-1" :aria-label="t(revealed ? 'welcome.listen' : 'study.review.showAnswer')" data-testid="study-try-card" @click="press" />
    </div>
    <StudyGradeBar class="try__grades" :left="LEFT" kind="fresh" :revealed="revealed" :buttons="settings.options.buttons" :previews="previews" :now="now" @reveal="press" @answer="answer" />
  </div>
</template>

<style scoped>
.try {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 12px;
}

.try__head {
  display: flex;
  align-items: center;
  gap: 12px 20px;
}

.try__about {
  min-width: 0;
  flex: 1;
}

.try__says {
  margin-top: 2px;
  font-size: 14px;
  line-height: 20px;
  color: var(--ink-muted);
}

.try__card {
  position: relative;
  overflow: hidden;
  min-height: 240px;
  flex: 1;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--background);
}

/* Made for a smaller place: here there is room to see it bigger. */
.try__ours {
  --bigger: 1;
  position: absolute;
  top: 0;
  left: 0;
  display: grid;
  width: calc(100% / var(--bigger));
  height: calc(100% / var(--bigger));
  transform: scale(var(--bigger));
  transform-origin: 0 0;
  container-type: size;
}

@media (min-width: 641px) and (min-height: 760px) {
  .try__ours {
    --bigger: 1.3;
  }
}

.try__drawn {
  position: absolute;
  inset: 0;
  opacity: 0;
}

/* Drawn without being seen, so that changing to it shows it at once. */
.try__drawn.is-on {
  z-index: 1;
  background: var(--background);
  opacity: 1;
}

/* Over whatever draws it. */
.try__press {
  position: absolute;
  z-index: 2;
  inset: 0;
}

/* There is one card: how many are left says nothing. */
.try__grades {
  min-height: 48px;
  flex-shrink: 0;
}

.try__grades :deep(.grade-bar__left) {
  display: none;
}

@media (max-width: 640px) {
  .try__head {
    flex-direction: column;
    align-items: stretch;
    gap: 16px;
  }

  /* The buttons say it all, and the card needs the place. It is still read out. */
  .try__about {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* From side to side, as in a review. */
  .try__card {
    margin-inline: calc(-1 * var(--side));
    border-inline: 0;
    border-radius: 0;
  }
}
</style>
