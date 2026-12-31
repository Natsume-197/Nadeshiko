<script setup lang="ts">
import { mdiTranslate } from '@mdi/js';
import { useCardFace } from '~/composables/useCardFace';
import type { CardLook, StudyCard } from '~/utils/study';
import { TEXT_SCALE, wordReading } from '~/utils/studyCardFace';
import { cardStandingOf } from '~/utils/studyCards';
import { pitchPatterns } from '~/utils/wordCard';

/** Our own card: the word and its sentence on the front; its reading, a real scene, or the reader's own, what it means and
 * its kanji on the back. The reader moves some of it to the front or takes it out: `data-shows` has the settings of each part. */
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
  pitch,
  rank,
  kanji,
  own,
  scene,
  shown,
  sentence,
  sentenceRuns,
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

const { pages } = useCardDictionaries(
  () => props.card,
  () => props.look,
);
watch(
  () => [props.card.key, props.card.scene?.segment.publicId, props.card.own?.picture, props.revealed],
  () => {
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

const reading = computed(() => wordReading(word.value));
/** The word said alone: as the reader brought it, or as we have it. */
const wordSound = computed(() => props.card.wordSound || pitchPatterns(word.value, word.value.reading)[0]?.audioUrl || '');

/** The word as a sentence of one word: pressing it opens its card, with other spellings, kanji and dictionaries. */
const headTokens = computed(() => {
  const { headword } = word.value;
  return [{ s: headword, d: headword, r: reading.value || headword, b: 0, e: headword.length, p: '' }];
});

/** The sentence is always there, to say which of its meanings the word has. Without a scene, the one of the dictionary. */
const frontRuns = computed(() => (sentence.value ? sentenceRuns.value : exampleRuns.value));
const asksWord = computed(() => props.look.front !== 'sentence' || frontRuns.value.length === 0);
const isNew = computed(() => props.card.schedule.state === 'new');
const readingInFront = computed(
  () => props.look.frontReading === 'always' || (props.look.frontReading === 'new' && isNew.value),
);
const pictureInFront = computed(() => props.look.picture === 'front' || props.look.picture === 'covered');
const standing = computed(() => (props.look.standing ? cardStandingOf(props.card.schedule) : null));
const textSize = computed(() => ({ '--card-text': TEXT_SCALE[props.look.textSize] }));
</script>

<template>
  <div v-if="!revealed" class="study-front" :style="textSize" data-testid="study-front">
    <StudyCardPicture v-if="pictureInFront && shown?.picture" class="study-front__picture" :card="card" :covered="look.picture === 'covered'" />
    <div v-if="asksWord" class="study-tile study-front__tile">
      <p v-if="readingInFront && reading && !furigana.some((part) => part.reading)" class="study-front__reading" lang="ja" data-testid="study-front-reading">{{ reading }}</p>
      <p class="study-front__word" lang="ja" data-testid="study-word">
        <template v-if="readingInFront && furigana.length > 0">
          <template v-for="(part, i) in furigana" :key="i"><ruby v-if="part.reading">{{ part.text }}<rt>{{ part.reading }}</rt></ruby><template v-else>{{ part.text }}</template></template>
        </template>
        <template v-else>{{ word.headword }}</template>
      </p>
    </div>
    <p v-if="frontRuns.length > 0" class="study-front__sentence" :class="{ 'is-alone': !asksWord, 'ph-no-capture': own }" lang="ja" data-testid="study-front-sentence"><span v-for="(run, i) in frontRuns" :key="i" :class="run.classes">{{ run.text }}</span></p>
    <UiAudioButton v-if="heard" class="study-front__play" :playing="playing" :aria-label="t('segment.playAudio')" data-testid="study-front-play" @click.stop="emit('play')" />
  </div>

  <div v-else class="study-back" :style="textSize" data-testid="study-back">
    <div class="study-back__top" :class="{ 'is-wide': shown?.picture && look.picture !== 'never' }" data-shows="picture">
      <section class="study-tile study-back__word" data-shows="pitch rank standing" :aria-label="t('study.review.word')">
        <div v-if="pitch.length > 0" class="study-back__reading">
          <StudyCardAccent v-for="pattern in pitch" :key="pattern.downstep" :pattern="pattern" :as-written="!reading" :playing="playingUrl !== '' && playingUrl === pattern.audioUrl" @play="playWord" />
        </div>
        <p v-else-if="reading" class="study-back__reading" lang="ja" data-testid="study-reading">{{ reading }}</p>
        <h2 class="study-back__headword" lang="ja" data-testid="study-answer-word">
          <SearchSegmentTokenText v-if="!card.kept" :key="card.key" :tokens="headTokens" @token-click="(query: string) => emit('search', query)" />
          <template v-else>{{ word.headword }}</template>
        </h2>
        <p v-if="standing || rank !== null" class="study-back__facts">
          <span v-if="standing" data-testid="study-standing"><StudyCardsDot :standing="standing" />{{ t(`study.cards.standing.${standing}`) }}</span>
          <span v-if="rank !== null" data-testid="study-rank">{{ t('tokenTooltip.kanjiWordRank', { rank: formatNumber(rank) }) }}</span>
        </p>
        <UiAudioButton v-if="wordSound" class="study-back__hear" size="sm" :playing="playingUrl === wordSound" :aria-label="t('tokenTooltip.playAudio')" data-testid="study-word-sound" @click.stop="playWord(wordSound)" />
      </section>
      <StudyCardPicture v-if="look.picture !== 'never'" class="study-back__picture" :card="card" />
    </div>

    <section class="study-back__scene" :class="{ 'has-sound': shown?.sound }" :aria-label="t('study.review.scene')">
      <p v-if="sentence" class="study-back__sentence" :class="{ 'ph-no-capture': own }" lang="ja" data-testid="study-sentence">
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
      <p v-else-if="example" class="study-back__sentence" lang="ja" data-testid="study-example"><span v-for="(run, i) in exampleRuns" :key="i" :class="run.classes">{{ run.text }}</span></p>
      <!-- A covered translation is there, out of focus, until it is touched. -->
      <div v-if="ownTranslation" class="study-back__translation ph-no-capture" data-shows="hideTranslation" data-testid="study-translation-own">
        <button v-if="ownTranslation.covered" type="button" class="study-back__covered" :aria-label="t('study.review.showTranslation')" @click.stop="uncover(ownTranslation.language)">
          <span aria-hidden="true">{{ ownTranslation.text }}</span>
        </button>
        <template v-else>{{ ownTranslation.text }}</template>
      </div>
      <div v-for="row in translations" :key="row.language" class="study-back__translation" data-shows="hideTranslation" :data-testid="`study-translation-${row.language}`">
        <button v-if="row.covered" type="button" class="study-back__covered" :aria-label="t('study.review.showTranslation')" @click.stop="uncover(row.language)">
          <span aria-hidden="true" v-html="row.html" />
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
      </div>
      <p v-if="!shown" class="study-back__none" data-testid="study-no-scene">{{ t('study.review.noScene') }}</p>
      <UiAudioButton v-if="shown?.sound" class="study-back__play" size="sm" :aria-label="t('segment.playAudio')" data-testid="study-play" @click.stop="emit('play')">
        <span v-if="playing" class="study-back__playing" aria-hidden="true"><i /><i /><i /></span>
      </UiAudioButton>
    </section>

    <section class="study-tile study-back__meaning" data-shows="dictionaries">
      <p v-if="card.meaning" class="study-back__own" data-testid="study-own-meaning">{{ card.meaning }}</p>
      <StudyCardMeanings v-else :key="card.key" :pages="pages" />
      <StudyCardNote v-if="card.note" :note="card.note" />
    </section>
    <StudyKanjiRows v-if="kanji.length > 0" data-shows="kanji" :kanji="kanji" :furigana="furigana" :headword="word.headword" />
  </div>
</template>

<style scoped>
.study-front,
.study-back {
  --card-ja: 'Klee One', 'Klee', var(--font-ja, 'Noto Sans JP'), 'Noto Sans CJK JP', sans-serif;
  --card-panel: light-dark(color-mix(in srgb, var(--ink) 5%, var(--surface)), var(--background));
  --card-blue: light-dark(#2f6db3, #93b9e6);
  --card-green: light-dark(#33805a, #8fd0a8);
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
}

.study-tile {
  border-radius: 10px;
  background: var(--card-panel);
}

.study-front {
  text-align: center;
}

.study-front__tile {
  display: flex;
  min-height: 150px;
  flex: 1 0 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px 12px;
}

.study-front__word,
.study-back__headword,
.study-front__sentence,
.study-back__sentence {
  font-family: var(--card-ja);
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.study-front__word {
  max-width: 100%;
  font-size: calc(clamp(44px, 17vw, 68px) * var(--card-text));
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
  align-self: center;
  border-radius: 10px;
}

.study-front__sentence {
  max-width: 34ch;
  align-self: center;
  padding: 8px 4px;
  font-size: calc(clamp(20px, 6vw, 24px) * var(--card-text));
  line-height: 1.5;
}

.study-front__sentence.is-alone {
  margin-block: auto;
  padding-block: 28px;
  font-size: calc(clamp(24px, 7vw, 32px) * var(--card-text));
}

.study-front__play {
  align-self: center;
  margin-bottom: 6px;
}

:is(.study-front__sentence, .study-back__sentence) :deep(.nd-word-hit),
.study-front__sentence .nd-word-hit,
.study-back__sentence .nd-word-hit {
  color: light-dark(#c92f32, #ff7976);
  text-decoration: none;
}

.study-back__top {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

.study-back__word {
  position: relative;
  display: flex;
  min-height: 104px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 8px 52px 10px;
  text-align: center;
}

.study-back__reading {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 2px 18px;
  font-family: var(--card-ja);
  font-size: calc(20px * var(--card-text));
  color: var(--card-blue);
}

.study-back__headword {
  font-size: calc(clamp(36px, 12vw, 48px) * var(--card-text));
  line-height: 1.25;
}

.study-back__facts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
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

.study-back__word .study-back__hear {
  position: absolute;
  right: 10px;
  bottom: 10px;
}

.study-back__picture {
  border-radius: 10px;
}

.study-back__picture:not(.is-own) {
  aspect-ratio: 2;
}

.study-back__scene {
  position: relative;
  padding: 6px 6px 8px;
  text-align: center;
}

.study-back__scene.has-sound {
  padding-inline-end: 42px;
}

.study-back__scene .study-back__play {
  position: absolute;
  top: 8px;
  right: 4px;
}

/* Small buttons with 44 px for a finger. */
.study-front__play {
  position: relative;
}

:is(.study-front__play, .study-back__play, .study-back__hear)::after {
  content: '';
  position: absolute;
  inset: -7px;
}

.study-back__sentence {
  font-size: calc(clamp(19px, 5.8vw, 23px) * var(--card-text));
  line-height: 1.5;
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

.study-back__translation {
  padding-top: 2px;
  font-size: calc(15px * var(--card-text));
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
  min-height: 32px;
  user-select: none;
}

.study-back__covered > span {
  filter: blur(5px);
}

.study-back__none {
  padding-top: 4px;
  font-size: calc(13px * var(--card-text));
  color: var(--ink-muted);
}

.study-back__meaning {
  flex: 1 0 auto;
  padding: 12px;
}

.study-back__own {
  font-size: calc(17px * var(--card-text));
  color: var(--ink);
  overflow-wrap: anywhere;
  white-space: pre-line;
}

@media (min-width: 760px) {
  .study-front,
  .study-back {
    gap: 10px;
    padding: 18px;
  }

  .study-front__tile {
    min-height: 219px;
  }

  .study-front__word {
    font-size: calc(96px * var(--card-text));
  }

  .study-front__sentence {
    padding: 14px 8px 0;
    font-size: calc(32px * var(--card-text));
  }

  .study-front__sentence.is-alone {
    padding-block: 60px;
  }

  .study-back__top.is-wide {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }

  .is-wide .study-back__picture {
    align-self: center;
  }

  .study-back__picture:not(.is-own) {
    aspect-ratio: 16 / 9;
  }

  .study-back__headword {
    font-size: calc(clamp(48px, 7vw, 76px) * var(--card-text));
  }

  .study-back__scene,
  .study-back__scene.has-sound {
    padding: 12px 52px;
  }

  .study-back__scene .study-back__play {
    top: 18px;
  }

  .study-back__sentence {
    font-size: calc(30px * var(--card-text));
  }

  .study-back__translation {
    font-size: calc(16px * var(--card-text));
  }

  .study-back__meaning {
    padding: 18px 20px;
  }
}

/* The compact view: less room between things, and a small picture. */
.review.is-compact :is(.study-front, .study-back) {
  gap: 6px;
  padding: 8px;
}

.review.is-compact .study-front__tile {
  min-height: 110px;
}

.review.is-compact .study-front__word {
  font-size: calc(clamp(40px, 12vw, 64px) * var(--card-text));
}

.review.is-compact .study-front__sentence:not(.is-alone) {
  padding: 4px;
  font-size: calc(clamp(18px, 5vw, 22px) * var(--card-text));
}

.review.is-compact .study-back__top.is-wide {
  grid-template-columns: minmax(0, 1fr) min(42%, 300px);
  gap: 6px;
}

.review.is-compact .is-wide .study-back__word {
  min-height: 0;
  padding-inline: 6px;
}

.review.is-compact .is-wide .study-back__word:has(.study-back__hear) {
  padding-bottom: 44px;
}

.review.is-compact .is-wide .study-back__hear {
  right: calc(50% - 16px);
  bottom: 6px;
}

.review.is-compact .study-back__headword {
  font-size: calc(clamp(28px, 8vw, 38px) * var(--card-text));
}

.review.is-compact .study-back__reading {
  font-size: calc(16px * var(--card-text));
}

.review.is-compact .study-back__scene {
  padding-block: 2px;
}

.review.is-compact .study-back__sentence {
  font-size: calc(clamp(17px, 4.6vw, 21px) * var(--card-text));
}

.review.is-compact .study-back__meaning {
  padding: 10px 12px;
}
</style>
