<script setup lang="ts">
import { mdiTranslate, mdiVolumeHigh } from '@mdi/js';
import { toHiragana } from '#shared/utils/wordEntry';
import { useCardFace } from '~/composables/useCardFace';
import type { StudyCard } from '~/utils/study';
import { SENSES, wordReading } from '~/utils/studyCardFace';
import type { CardStanding } from '~/utils/studyCards';

/** A card with nothing hidden: its scene, and then its word. One that is `coming` is only what a list says of it, with room
 * for the rest. */
const props = defineProps<{ card: StudyCard; standing: CardStanding; deck: string; coming?: boolean }>();
const emit = defineEmits<{ search: [query: string] }>();

const LOOK = { pitch: true, rank: true, kanji: true, hideTranslation: false } as const;
/** From here on, a sentence over a picture is written smaller. */
const LONG_SENTENCE = 48;

const { t } = useI18n();
const { formatNumber } = useFormat();
const { playing, play, stop } = useSceneAudio();
const { playingUrl, playHeadword, stopHeadword } = useHeadwordAudio('study');
const {
  word,
  furigana,
  reading,
  pitch,
  rank,
  kanji,
  own,
  scene,
  shown,
  sentence,
  sentenceRuns,
  source,
  senses,
  example,
  exampleRuns,
  translated,
  translations,
  ownTranslation,
  uncover,
} = useCardFace(
  () => props.card,
  () => LOOK,
);

const allSenses = ref(false);
watch(
  () => props.card.key,
  () => {
    allSenses.value = false;
    stop();
    stopHeadword();
  },
);
const visibleSenses = computed(() => (allSenses.value ? senses.value : senses.value.slice(0, SENSES)));

function playScene() {
  stopHeadword();
  if (playing.value) stop();
  else play(shown.value?.sound);
}
function playWord(url: string) {
  stop();
  playHeadword(url);
}

/** The reading in the letters that go over the kanji. A word that is written in kana is read as it is written. */
const inKana = (text: string) => (reading.value || furigana.value.length > 0 ? toHiragana(text) : text);

/** The scenes of the site have room for their sentence. Those of the reader can be of any size, and it goes under them. */
const isOver = computed(() => sentence.value !== null && scene.value !== null && Boolean(shown.value?.picture));
const isLong = computed(() => (sentence.value?.content.length ?? 0) > LONG_SENTENCE);
const facts = computed(() =>
  [
    ...(rank.value === null
      ? []
      : [t('study.cards.top', { rank: formatNumber(Math.max(1, Math.ceil(rank.value / 100)) * 100) })]),
    ...(props.deck ? [props.deck] : []),
  ].join(' · '),
);
</script>

<template>
  <div class="card-face">
    <div v-if="shown?.picture" class="card-face__picture" :title="source">
      <StudyCardPicture :card="card" />
      <div v-if="isOver && sentence" class="card-face__over">
        <p class="card-face__said nd-sentence-ja" :class="{ 'is-long': isLong }" lang="ja" data-testid="study-sentence">
          <SearchSegmentTokenText
            v-if="sentence.tokens"
            :key="scene?.segment.publicId ?? card.key"
            :tokens="sentence.tokens"
            :result="scene ?? undefined"
            :spans="sentence.matchSpans"
            @token-click="(query: string) => emit('search', query)"
          />
          <template v-else><span v-for="(run, i) in sentenceRuns" :key="i" :class="run.classes">{{ run.text }}</span></template>
        </p>
      </div>
      <button v-if="shown.sound && isOver" type="button" class="card-face__play" :class="{ 'is-playing': playing }" :aria-label="t('segment.playAudio')" :title="t('segment.playAudio')" data-testid="study-play" @click="playScene">
        <UiBaseIcon :path="mdiVolumeHigh" w="w-5" h="h-5" :size="20" />
      </button>
    </div>
    <div v-else-if="coming" class="card-face__picture is-coming" />

    <div class="card-face__text">
      <div v-if="!isOver && (sentence || shown?.sound)" class="card-face__line">
        <p v-if="sentence" class="card-face__sentence nd-sentence-ja" :class="{ 'ph-no-capture': own }" lang="ja" data-testid="study-sentence">
          <SearchSegmentTokenText
            v-if="sentence.tokens"
            :key="scene?.segment.publicId ?? card.key"
            :tokens="sentence.tokens"
            :result="scene ?? undefined"
            :spans="sentence.matchSpans"
            @token-click="(query: string) => emit('search', query)"
          />
          <template v-else><span v-for="(run, i) in sentenceRuns" :key="i" :class="run.classes">{{ run.text }}</span></template>
        </p>
        <button v-if="shown?.sound" type="button" class="nd-study-icon" :aria-label="t('segment.playAudio')" :title="t('segment.playAudio')" data-testid="study-play" @click="playScene">
          <UiBaseIcon :path="mdiVolumeHigh" w="w-5" h="h-5" :size="19" />
        </button>
      </div>
      <p v-else-if="example" class="card-face__sentence nd-sentence-ja" lang="ja" data-testid="study-example"><span v-for="(run, i) in exampleRuns" :key="i" :class="run.classes">{{ run.text }}</span></p>

      <div v-if="coming && translated.length > 0" class="card-face__translations"><span v-for="language in translated" :key="language" class="nd-study-bone" /></div>
      <ul v-else-if="ownTranslation || translations.length > 0" class="card-face__translations">
        <li v-if="ownTranslation" class="ph-no-capture" :data-testid="`study-translation-${ownTranslation.language}`">
          <button v-if="ownTranslation.covered" type="button" class="card-face__covered" @click="uncover(ownTranslation.language)">{{ t('study.review.showTranslation') }}</button>
          <template v-else>{{ ownTranslation.text }}</template>
        </li>
        <li v-for="row in translations" :key="row.language" :data-testid="`study-translation-${row.language}`">
          <button v-if="row.covered" type="button" class="card-face__covered" @click="uncover(row.language)">{{ t('study.review.showTranslation') }}</button>
          <template v-else>
            <span :lang="row.language.toLowerCase()" v-html="row.html" />
            <UiBaseIcon v-if="row.machine" :path="mdiTranslate" w="w-4" h="h-4" :size="15" class="card-face__machine" role="img" :aria-label="t('searchpage.main.labels.mtTooltip')" :title="t('searchpage.main.labels.mtTooltip')" />
          </template>
        </li>
      </ul>

      <div class="card-face__head" :class="{ 'is-first': !sentence && !example }">
        <h3 class="card-face__word nd-sentence-ja" lang="ja" data-testid="study-answer-word">{{ word.headword }}</h3>
        <button v-if="card.wordSound" type="button" class="nd-study-icon" :class="{ 'is-playing': playingUrl === card.wordSound }" :aria-label="t('tokenTooltip.playAudio')" :title="t('tokenTooltip.playAudio')" data-testid="study-word-sound" @click="playWord(card.wordSound)">
          <UiBaseIcon :path="mdiVolumeHigh" w="w-5" h="h-5" :size="19" />
        </button>
        <span v-for="pattern in pitch" :key="pattern.downstep" class="card-face__pitch" data-testid="study-pitch">
          <span class="card-face__kana" lang="ja" :title="pattern.source || undefined"><i v-for="(mora, i) in pattern.morae" :key="i" :class="{ 'is-high': mora.high, 'is-drop': mora.drop }">{{ inKana(mora.text) }}</i></span>
          <button v-if="pattern.audioUrl && !card.wordSound" type="button" class="nd-study-icon" :class="{ 'is-playing': playingUrl === pattern.audioUrl }" :aria-label="t('tokenTooltip.playAudio')" :title="t('tokenTooltip.playAudio')" data-testid="pitch-audio" @click="playWord(pattern.audioUrl)">
            <UiBaseIcon :path="mdiVolumeHigh" w="w-5" h="h-5" :size="19" />
          </button>
        </span>
        <span v-if="pitch.length === 0 && wordReading(word)" class="card-face__kana" lang="ja" data-testid="study-reading">{{ wordReading(word) }}</span>
        <span class="card-face__state" data-testid="study-card-state">
          <StudyCardsDot :standing="standing" />
          {{ t(`study.cards.standing.${standing}`) }}
        </span>
      </div>

      <p v-if="card.meaning" class="card-face__meaning" data-testid="study-own-meaning">{{ card.meaning }}</p>
      <template v-else>
        <ol v-if="visibleSenses.length > 0" class="card-face__senses" data-testid="study-senses">
          <li v-for="(sense, i) in visibleSenses" :key="i">
            <span v-if="senses.length > 1" class="card-face__number" aria-hidden="true">{{ i + 1 }}</span>
            <span><span v-for="(gloss, g) in sense.glosses" :key="g" :lang="gloss.lang">{{ gloss.text }}</span></span>
          </li>
        </ol>
        <p v-else-if="!coming" class="card-face__none">{{ t('study.review.noMeaning') }}</p>
        <button v-if="senses.length > SENSES && !allSenses" type="button" class="card-face__more" data-testid="study-more-senses" @click="allSenses = true">{{ t('study.review.moreMeanings', { count: senses.length - SENSES }) }}</button>
      </template>
      <StudyCardNote v-if="card.note" :note="card.note" />
      <p v-if="facts" class="card-face__facts" data-testid="study-rank">{{ facts }}</p>
      <!-- The one of a word with a single kanji says what the word does. -->
      <StudyCardKanji v-if="kanji.length > 1" :kanji="kanji" class="card-face__kanji" />
    </div>
  </div>
</template>

<style scoped>
.card-face__picture {
  position: relative;
}

/* As big as the one that comes. */
.card-face__picture.is-coming {
  aspect-ratio: 16 / 9;
  background: var(--surface-hover);
}

.card-face__over {
  position: absolute;
  inset: auto 0 0;
  padding: 64px 64px 14px 20px;
  background: linear-gradient(transparent, rgb(0 0 0 / 0.82));
}

.card-face__said {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.45;
  color: #fff;
  text-shadow: 0 1px 3px rgb(0 0 0 / 0.65);
  overflow-wrap: anywhere;
}

.card-face__said.is-long {
  font-size: 16px;
}

.card-face__said :deep(.nd-word-hit) {
  color: #ff9d98;
  text-decoration: none;
}

/* The small letters are the first to be lost over a picture. */
.card-face__said :deep(rt) {
  color: rgb(255 255 255 / 0.92);
  text-shadow: 0 0 3px rgb(0 0 0 / 0.9);
}

.card-face__play {
  position: absolute;
  right: 12px;
  bottom: 12px;
  display: grid;
  width: 36px;
  height: 36px;
  place-items: center;
  border-radius: 8px;
  background: rgb(20 20 20 / 0.7);
  color: #fff;
}

.card-face__play:hover {
  background: #000;
}

.card-face .is-playing {
  color: var(--accent-soft);
}

/* 44 px for a finger. */
.card-face__play::after {
  content: '';
  position: absolute;
  inset: -4px;
}

.card-face__text {
  padding: 14px 20px 16px;
}

.card-face__line {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.card-face__sentence {
  min-width: 0;
  flex: 1;
  font-size: 19px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.card-face__sentence :deep(.nd-word-hit) {
  color: light-dark(#c92f32, #ff9d98);
  text-decoration: none;
}

.card-face__translations {
  display: grid;
  gap: 4px;
  font-size: 14px;
  line-height: 1.45;
  color: var(--ink-muted);
}

:is(.card-face__line, .card-face__sentence) + .card-face__translations {
  margin-top: 4px;
}

/* As high as a line of it. */
.card-face__translations .nd-study-bone {
  width: 70%;
  margin-block: 3px;
}

.card-face__machine {
  display: inline-block;
  margin-inline-start: 6px;
  vertical-align: -3px;
  color: var(--ink-faint);
}

.card-face__covered {
  width: 100%;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--surface-lift);
  text-align: start;
}

.card-face__covered:hover {
  color: var(--ink);
}

.card-face__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 6px;
}

/* What the scene says and what the word is are two things. */
:is(.card-face__line, .card-face__sentence, .card-face__translations) + .card-face__head {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--study-line);
}

.card-face__word {
  margin-inline-end: 8px;
  font-size: 32px;
  font-weight: 700;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.card-face__pitch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.card-face__kana {
  display: inline-flex;
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.card-face__kana i {
  padding-top: 1px;
  border-top: 1.5px solid transparent;
  font-style: normal;
}

.card-face__kana .is-high {
  border-top-color: var(--ink);
  color: var(--ink);
}

.card-face__kana .is-drop {
  border-inline-end: 1.5px solid var(--ink);
}

.card-face__state {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-inline-start: auto;
  font-size: 14px;
  font-weight: 500;
}

.card-face__meaning,
.card-face__senses {
  margin-top: 4px;
  font-size: 16px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.card-face__meaning {
  white-space: pre-line;
}

.card-face__senses li {
  display: flex;
  gap: 10px;
}

.card-face__senses li > span:last-child > span {
  display: block;
}

.card-face__number {
  min-width: 1ch;
  flex-shrink: 0;
  font-size: 14px;
  line-height: 24px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.card-face__more {
  padding-block: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-muted);
}

.card-face__more:hover {
  color: var(--ink);
}

.card-face__none {
  margin-top: 4px;
  font-size: 14px;
  color: var(--ink-muted);
}

.card-face__facts {
  margin-top: 4px;
  font-size: 13px;
  color: var(--ink-faint);
}

.card-note + .card-face__facts {
  margin-top: 12px;
}

.card-face__kanji {
  padding-top: 10px;
  border-top: 1px solid var(--study-line);
}

@media (max-width: 640px) {
  .card-face__text {
    padding: 18px 20px;
  }

  .card-face__translations {
    font-size: 15px;
  }

  :is(.card-face__line, .card-face__sentence, .card-face__translations) + .card-face__head {
    margin-top: 16px;
    padding-top: 0;
    border-top: 0;
  }

  .card-face__word {
    font-size: 36px;
  }

  .card-face__meaning,
  .card-face__senses {
    font-size: 17px;
  }

  .card-face__number {
    line-height: 26px;
  }
}
</style>
