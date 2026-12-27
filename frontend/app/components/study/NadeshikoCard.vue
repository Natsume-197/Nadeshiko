<script setup lang="ts">
import { mdiTranslate } from '@mdi/js';
import { useCardFace } from '~/composables/useCardFace';
import type { CardLook, StudyCard } from '~/utils/study';
import { SENSES, TEXT_SCALE, wordReading } from '~/utils/studyCardFace';
import { cardStandingOf } from '~/utils/studyCards';
import PitchPattern from '~/components/search/segment/PitchPattern.vue';

/** Our own card: the word on the front; its reading, its meaning and a real scene, or the reader's own, on the back. The
 * reader moves some of it to the front or takes it out. */
const props = defineProps<{
  card: StudyCard;
  revealed: boolean;
  look: CardLook;
  playing: boolean;
  /** The front has something to hear. */
  heard?: boolean;
}>();
const emit = defineEmits<{
  play: [];
  /** The word's recording starts, so the scene has to stop. */
  wordPlay: [];
  search: [query: string];
}>();

const { t } = useI18n();
const { formatNumber } = useFormat();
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
  translations,
  ownTranslation,
  uncover,
  coverAll,
} = useCardFace(
  () => props.card,
  () => props.look,
);

const allSenses = ref(false);
const hintShown = ref(false);
watch(
  () => [props.card.key, props.card.scene?.segment.publicId, props.card.own?.picture, props.revealed],
  () => {
    allSenses.value = false;
    hintShown.value = false;
    coverAll();
    stopHeadword();
  },
);

function playWord(url: string) {
  emit('wordPlay');
  playHeadword(url, props.look.soundSpeed);
}
watch(
  () => props.playing,
  (playing) => {
    if (playing) stopHeadword();
  },
);

/** The word as a sentence of one word: pressing it opens its card, with other spellings, kanji and dictionaries. */
const headTokens = computed(() => {
  const { headword } = word.value;
  const f = furigana.value.map(({ text, reading: r }) => (r ? { t: text, r } : { t: text }));
  return [{ s: headword, d: headword, r: wordReading(word.value) || headword, b: 0, e: headword.length, p: '', ...(f.length > 0 ? { f } : {}) }];
});

/** What the front asks with. A word that is written like another one needs its sentence to be told apart. */
const asks = computed(() => {
  const { front } = props.look;
  const needsSentence = props.card.ambiguous && front !== 'sentence' && front !== 'both';
  const hasSentence = sentence.value !== null && (front !== 'word' || needsSentence);
  return {
    word: front !== 'sentence' || !hasSentence,
    sentence: hasSentence,
    covered: front === 'hint' && !needsSentence && !hintShown.value,
    size: front === 'word' || front === 'hint' ? 'is-hint' : front === 'both' ? 'is-both' : null,
  };
});
const isNew = computed(() => props.card.schedule.state === 'new');
const readingInFront = computed(
  () => props.look.frontReading === 'always' || (props.look.frontReading === 'new' && isNew.value),
);
const pictureInFront = computed(() => props.look.picture === 'front' || props.look.picture === 'covered');
const standing = computed(() => (props.look.standing ? cardStandingOf(props.card.schedule) : null));
const textSize = computed(() => ({ '--card-text': TEXT_SCALE[props.look.textSize] }));
const visibleSenses = computed(() => (allSenses.value ? senses.value : senses.value.slice(0, SENSES)));
</script>

<template>
  <div v-if="!revealed" class="study-front" :style="textSize" data-testid="study-front">
    <p v-if="isNew" class="study-front__new">{{ t('study.review.newWord') }}</p>
    <StudyCardPicture v-if="pictureInFront && shown?.picture" class="study-front__picture" :card="card" :covered="look.picture === 'covered'" />
    <div v-if="asks.word">
      <p v-if="readingInFront && reading" class="study-front__reading" lang="ja" data-testid="study-front-reading">{{ reading }}</p>
      <p class="study-front__word nd-sentence-ja" lang="ja" data-testid="study-word">
        <template v-if="readingInFront && furigana.length > 0">
          <template v-for="(part, i) in furigana" :key="i"><ruby v-if="part.reading">{{ part.text }}<rt>{{ part.reading }}</rt></ruby><template v-else>{{ part.text }}</template></template>
        </template>
        <template v-else>{{ word.headword }}</template>
      </p>
    </div>
    <button v-if="asks.sentence && asks.covered" type="button" class="study-front__cover" data-testid="study-front-hint" @click.stop="hintShown = true">
      {{ t('study.review.showSentence') }}
    </button>
    <p
      v-else-if="asks.sentence"
      class="study-front__sentence nd-sentence-ja"
      :class="asks.size"
      lang="ja"
      data-testid="study-front-sentence"
    ><span v-for="(run, i) in sentenceRuns" :key="i" :class="run.classes">{{ run.text }}</span></p>
    <UiAudioButton v-if="heard" class="study-front__play" :playing="playing" :aria-label="t('study.listening.play')" data-testid="study-front-play" @click.stop="emit('play')" />
  </div>

  <div v-else class="study-back" :class="{ 'is-wide': shown?.picture && look.picture !== 'never' }" :style="textSize" data-testid="study-back">
    <section class="study-back__word" :aria-label="t('study.review.word')">
      <div class="study-back__top">
      <div>
      <p v-if="reading" class="study-back__reading" lang="ja" data-testid="study-reading">{{ reading }}</p>
      <h2 class="study-back__headword nd-sentence-ja" lang="ja" data-testid="study-answer-word">
        <SearchSegmentTokenText v-if="!card.kept" :key="card.key" :tokens="headTokens" show-readings @token-click="(query: string) => emit('search', query)" />
        <template v-else-if="furigana.length > 0">
          <template v-for="(part, i) in furigana" :key="i"><ruby v-if="part.reading">{{ part.text }}<rt>{{ part.reading }}</rt></ruby><template v-else>{{ part.text }}</template></template>
        </template>
        <template v-else>{{ word.headword }}</template>
        <UiAudioButton
          v-if="card.wordSound"
          class="study-back__hear"
          size="sm"
          :playing="playingUrl === card.wordSound"
          :aria-label="t('tokenTooltip.playAudio')"
          data-testid="study-word-sound"
          @click.stop="playWord(card.wordSound)"
        />
      </h2>
      </div>
      <div v-if="pitch.length > 0" class="study-back__pitch">
        <PitchPattern
          v-for="pattern in pitch"
          :key="pattern.downstep"
          class="study-back__pattern"
          :pattern="pattern"
          :playing="playingUrl !== '' && playingUrl === pattern.audioUrl"
          @play="playWord"
        />
      </div>
      </div>

      <p v-if="standing || rank !== null" class="study-back__facts">
        <span v-if="standing" data-testid="study-standing"><StudyCardsDot :standing="standing" />{{ t(`study.cards.standing.${standing}`) }}</span>
        <span v-if="rank !== null" data-testid="study-rank">{{ t('tokenTooltip.kanjiWordRank', { rank: formatNumber(rank) }) }}</span>
      </p>

      <p v-if="card.meaning" class="study-back__own" data-testid="study-own-meaning">{{ card.meaning }}</p>
      <template v-else>
        <ol v-if="visibleSenses.length > 0" class="study-back__senses" data-testid="study-senses">
          <li v-for="(sense, i) in visibleSenses" :key="i" class="study-back__sense">
            <span v-if="senses.length > 1" class="study-back__number" aria-hidden="true">{{ i + 1 }}</span>
            <span class="study-back__gloss">
              <span v-if="sense.partsOfSpeech.length > 0" class="study-back__pos">{{ sense.partsOfSpeech.map((tag) => tag.label).join(', ') }}</span>
              <span v-for="(gloss, g) in sense.glosses" :key="g" :lang="gloss.lang" class="study-back__text">{{ gloss.text }}</span>
            </span>
          </li>
        </ol>
        <p v-else class="study-back__empty">{{ t('study.review.noMeaning') }}</p>
        <button
          v-if="senses.length > SENSES && !allSenses"
          type="button"
          class="study-back__more"
          data-testid="study-more-senses"
          @click.stop="allSenses = true"
        >{{ t('study.review.moreMeanings', { count: senses.length - SENSES }) }}</button>
      </template>
      <StudyCardKanji v-if="kanji.length > 0" :kanji="kanji" />
      <p v-if="card.note" class="study-back__note" data-testid="study-note">{{ card.note }}</p>
    </section>

    <StudyCardPicture v-if="look.picture !== 'never'" class="study-back__picture" :card="card" />

    <section class="study-back__scene" :aria-label="t('study.review.scene')">
      <div v-if="shown && (sentence || shown.sound)" class="study-back__line">
        <UiAudioButton
          v-if="shown.sound"
          class="study-back__play"
          :aria-label="t('segment.playAudio')"
          data-testid="study-play"
          @click.stop="emit('play')"
        >
          <span v-if="playing" class="study-back__playing" aria-hidden="true"><i /><i /><i /></span>
        </UiAudioButton>
        <p v-if="sentence" class="study-back__sentence nd-sentence-ja" :class="{ 'ph-no-capture': own }" lang="ja" data-testid="study-sentence">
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
      <p v-else-if="example" class="study-back__sentence nd-sentence-ja" lang="ja" data-testid="study-example"><span v-for="(run, i) in exampleRuns" :key="i" :class="run.classes">{{ run.text }}</span></p>
      <div v-if="ownTranslation" class="study-back__translations ph-no-capture" :data-testid="`study-translation-${ownTranslation.language}`">
        <button v-if="ownTranslation.covered" type="button" class="study-back__covered" @click.stop="uncover(ownTranslation.language)">
          {{ t('study.review.showTranslation') }}
        </button>
        <template v-else>{{ ownTranslation.text }}</template>
      </div>
      <ul v-if="translations.length > 0" class="study-back__translations">
        <li v-for="row in translations" :key="row.language" :data-testid="`study-translation-${row.language}`">
          <button v-if="row.covered" type="button" class="study-back__covered" @click.stop="uncover(row.language)">
            {{ t('study.review.showTranslation') }}
          </button>
          <template v-else>
            <span :lang="row.language.toLowerCase()" v-html="row.html" />
            <UiBaseIcon
              v-if="row.machine"
              :path="mdiTranslate"
              w="w-4"
              h="h-4"
              size="15"
              class="study-back__machine"
              role="img"
              :aria-label="t('searchpage.main.labels.mtTooltip')"
              :title="t('searchpage.main.labels.mtTooltip')"
            />
          </template>
        </li>
      </ul>
      <p v-if="shown" class="study-back__source" data-testid="study-source">{{ source }}</p>
      <p v-else class="study-back__source" data-testid="study-no-scene">{{ t('study.review.noScene') }}</p>
    </section>
  </div>
</template>

<style scoped>
.study-front {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  min-height: 100%;
  padding: 32px 20px 40px;
  text-align: center;
}

.study-front__new {
  padding: 3px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: color-mix(in srgb, var(--accent-soft) 88%, var(--ink));
  font-size: 12px;
  font-weight: 700;
}

.study-front__word,
.study-back__headword {
  font-weight: 700;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.study-front__word {
  font-size: calc(clamp(44px, 14vw, 84px) * var(--card-text));
  line-height: 1.2;
}

.study-front__word rt {
  font-size: 0.3em;
  font-weight: 500;
  color: var(--ink-muted);
}

.study-front__reading {
  font-size: calc(18px * var(--card-text));
  color: var(--ink-muted);
}

.study-front__picture {
  --picture-max: min(34dvh, 240px);
  width: min(100%, 420px);
  border-radius: 10px;
}

.study-front__cover {
  padding: 10px 18px;
  border-radius: 8px;
  background: var(--surface-lift);
  font-size: calc(14px * var(--card-text));
  color: var(--ink-muted);
}

.study-front__cover:hover {
  color: var(--ink);
}

.study-front__sentence,
.study-back__sentence {
  color: var(--ink);
  overflow-wrap: anywhere;
}

.study-front__sentence {
  max-width: 34ch;
  font-size: calc(clamp(22px, 6vw, 32px) * var(--card-text));
  line-height: 1.6;
}

.study-front__sentence.is-both {
  font-size: calc(clamp(18px, 5vw, 24px) * var(--card-text));
}

.study-front__sentence.is-hint {
  font-size: calc(clamp(16px, 4.4vw, 20px) * var(--card-text));
  color: var(--ink-muted);
}

.nd-sentence-ja :deep(.nd-word-hit) {
  color: light-dark(#c92f32, #ff7976);
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 3px;
}

.study-back {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}

.study-back__word {
  padding: 18px 20px 0;
}

.study-back__reading {
  font-size: calc(16px * var(--card-text));
  color: var(--ink-muted);
}

.study-back__headword {
  font-size: calc(clamp(34px, 9vw, 46px) * var(--card-text));
  line-height: 1.35;
}

.study-back__headword rt {
  font-size: 0.36em;
  font-weight: 500;
  color: var(--ink-muted);
}

.study-back__top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 4px 20px;
}

.study-back__pitch {
  zoom: var(--card-text);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  color: var(--ink-muted);
}

.study-back__pattern {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.study-back__facts {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 14px;
  margin-top: 4px;
  font-size: calc(13px * var(--card-text));
  color: var(--ink-muted);
}

.study-back__facts > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.study-back__senses {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
}

.study-back__sense {
  display: flex;
  gap: 10px;
  line-height: 1.45;
}

.study-back__number {
  flex: 0 0 auto;
  min-width: 1ch;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.study-back__gloss {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.study-back__pos {
  font-size: calc(12px * var(--card-text));
  color: var(--ink-muted);
}

.study-back__text,
.study-back__own {
  font-size: calc(17px * var(--card-text));
  color: var(--ink);
}

.study-back__own,
.study-back__note,
.study-back__empty {
  margin-top: 12px;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.study-back__note,
.study-back__empty {
  font-size: calc(14px * var(--card-text));
  color: var(--ink-muted);
}

.study-back__hear {
  margin-inline-start: 12px;
  vertical-align: middle;
}

/* Small buttons with 44 px for a finger. */
.study-front__play,
.study-back__play,
.study-back__hear,
.study-back__more {
  position: relative;
}

.study-front__play::after,
.study-back__play::after,
.study-back__hear::after,
.study-back__more::after {
  content: '';
  position: absolute;
  inset: -7px;
}

.study-back__more {
  margin-top: 6px;
  padding: 6px 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-muted);
}

.study-back__more:hover {
  color: var(--ink);
}

.study-back__scene {
  padding: 0 20px 18px;
}

.study-back__line {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.study-back__sentence {
  min-width: 0;
  flex: 1;
  padding-top: 4px;
  font-size: calc(clamp(19px, 5vw, 23px) * var(--card-text));
  line-height: 1.6;
}

.study-back__playing {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 14px;
}

.study-back__playing i {
  width: 3px;
  height: 100%;
  border-radius: 2px;
  background: currentColor;
  transform-origin: bottom;
  animation: study-sound 0.7s ease-in-out infinite alternate;
}

.study-back__playing i:nth-child(2) {
  animation-delay: 0.2s;
}

.study-back__playing i:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes study-sound {
  from {
    transform: scaleY(0.35);
  }
  to {
    transform: scaleY(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .study-back__playing i {
    animation: none;
  }
}

.study-back__translations {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
  font-size: calc(16px * var(--card-text));
  line-height: 1.45;
  color: var(--ink-muted);
}

.study-back__machine {
  margin-inline-start: 6px;
  vertical-align: middle;
  color: var(--ink-muted);
}

.study-back__covered {
  width: 100%;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--surface-lift);
  font-size: calc(14px * var(--card-text));
  color: var(--ink-muted);
  text-align: start;
}

.study-back__covered:hover {
  color: var(--ink);
}

.study-back__source {
  margin-top: 10px;
  font-size: calc(13px * var(--card-text));
  color: var(--ink-muted);
}

@media (min-width: 760px) {
  /* However wide the card is, the picture leaves room on the screen for the sentence under it. */
  .study-back.is-wide {
    grid-template-columns: minmax(0, 1fr) clamp(280px, (100dvh - 400px) * 16 / 9, 51%);
    gap: 0 22px;
    padding: 22px;
  }

  .is-wide .study-back__word {
    padding: 0;
  }

  .is-wide .study-back__picture {
    align-self: start;
    border-radius: 10px;
  }

  .is-wide .study-back__scene {
    grid-column: 1 / -1;
    margin-top: 18px;
    padding: 16px 0 0;
    border-top: 1px solid var(--line-subtle);
  }
}

/* The compact view: less room between things, and a small picture. */
.review.is-compact .study-front {
  gap: 12px;
  padding: 16px;
}

.review.is-compact .study-front__word {
  font-size: calc(clamp(40px, 12vw, 64px) * var(--card-text));
}

.review.is-compact .study-back {
  gap: 8px;
}

.review.is-compact .study-back__word {
  padding: 12px 14px 0;
}

.review.is-compact .study-back__scene {
  padding: 0 14px 12px;
}

.review.is-compact .study-back__headword {
  font-size: calc(clamp(28px, 8vw, 36px) * var(--card-text));
  line-height: 1.3;
}

.review.is-compact :is(.study-back__senses, .study-back__own, .study-back__note, .study-back__empty) {
  margin-top: 6px;
}

.review.is-compact .study-back__senses {
  gap: 2px;
}

.review.is-compact .study-back__sense {
  line-height: 1.35;
}

.review.is-compact .study-back__pos {
  font-size: calc(11px * var(--card-text));
}

.review.is-compact :is(.study-back__text, .study-back__own) {
  font-size: calc(15px * var(--card-text));
}

.review.is-compact .study-back__sentence {
  padding-top: 2px;
  font-size: calc(clamp(17px, 4.6vw, 20px) * var(--card-text));
  line-height: 1.5;
}

.review.is-compact .study-back__translations {
  gap: 2px;
  margin-top: 4px;
  font-size: calc(14px * var(--card-text));
  line-height: 1.4;
}

.review.is-compact .study-back__source {
  margin-top: 4px;
  font-size: calc(12px * var(--card-text));
}

@media (max-width: 759px) {
  /* The picture goes beside the word, and what the word means, under both. */
  .review.is-compact .study-back.is-wide {
    grid-template-columns: minmax(0, 1fr) 42%;
    gap: 0 12px;
    padding: 12px 14px;
  }

  .review.is-compact .is-wide .study-back__word {
    display: contents;
  }

  .review.is-compact .is-wide .study-back__word > * {
    grid-column: 1 / -1;
  }

  .review.is-compact .is-wide .study-back__more {
    justify-self: start;
  }

  .review.is-compact .is-wide .study-back__top {
    grid-area: 1 / 1;
    align-content: center;
  }

  .review.is-compact .is-wide .study-back__picture {
    grid-area: 1 / 2;
    align-self: center;
    border-radius: 8px;
  }

  .review.is-compact .is-wide .study-back__scene {
    grid-column: 1 / -1;
    margin-top: 8px;
    padding: 8px 0 0;
    border-top: 1px solid var(--line-subtle);
  }
}

@media (min-width: 760px) {
  .review.is-compact .study-back.is-wide {
    grid-template-columns: minmax(0, 1fr) min(34%, 340px);
    gap: 0 18px;
    padding: 14px 16px;
  }

  .review.is-compact .is-wide .study-back__word {
    padding: 0;
  }

  .review.is-compact .is-wide .study-back__scene {
    margin-top: 12px;
    padding: 10px 0 0;
  }
}
</style>
