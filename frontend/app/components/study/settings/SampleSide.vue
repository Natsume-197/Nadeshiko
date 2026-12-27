<script setup lang="ts">
import { mdiVolumeHigh } from '@mdi/js';
import { useCardFace } from '~/composables/useCardFace';
import type { StudyCard, StudyOptions } from '~/utils/study';
import { TEXT_SCALE, wordReading } from '~/utils/studyCardFace';
import { cardStandingOf } from '~/utils/studyCards';

/** One side of our own card, small: all that the settings put in it, with nothing to press. */
const props = defineProps<{ card: StudyCard; look: StudyOptions; back: boolean }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const { shouldBlur } = useContentRating();
const { word, furigana, pitch, rank, kanji, own, scene, shown, sentenceRuns, senses, translations, ownTranslation } = useCardFace(
  () => props.card,
  () => props.look,
);

const picture = computed(() => {
  const { picture: place } = props.look;
  const isHere = props.back ? place !== 'never' : place === 'front' || place === 'covered';
  return isHere ? (shown.value?.picture ?? null) : null;
});
const isCovered = computed(
  () => (!props.back && props.look.picture === 'covered') || (scene.value !== null && shouldBlur(scene.value.segment.contentRating)),
);

const hasSentence = computed(() => sentenceRuns.value.length > 0);
const isWordAsked = computed(() => props.back || props.look.front !== 'sentence' || !hasSentence.value);
const isRead = computed(() => props.back || props.look.frontReading === 'always');
const says = computed((): 'sentence' | 'covered' | null => {
  if (!hasSentence.value) return null;
  if (props.back) return 'sentence';
  if (props.look.front === 'word') return null;
  return props.look.front === 'hint' ? 'covered' : 'sentence';
});
const isHeard = computed(() => (props.back ? props.look.backSound : props.look.frontSound) !== 'none');

const facts = computed(() => {
  const [pattern] = pitch.value;
  return [
    ...(pattern ? [{ id: 'pitch', text: `${wordReading(word.value) || word.value.headword} [${pattern.downstep}]`, lang: 'ja' }] : []),
    ...(rank.value === null ? [] : [{ id: 'rank', text: `#${formatNumber(rank.value)}` }]),
  ];
});
const standing = computed(() => (props.look.standing ? cardStandingOf(props.card.schedule) : null));
const meaning = computed(() => props.card.meaning ?? senses.value[0]?.glosses.map(({ text }) => text).join('; ') ?? '');
const translation = computed(() => {
  const [first] = translations.value;
  if (ownTranslation.value) return { covered: ownTranslation.value.covered, html: null, text: ownTranslation.value.text };
  return first ? { covered: first.covered, html: first.html, text: '' } : null;
});
</script>

<template>
  <div class="sample-side" :style="{ '--card-text': TEXT_SCALE[look.textSize] }" :data-testid="`study-sample-${back ? 'answer' : 'front'}`">
    <div v-if="picture" class="sample-side__picture" :class="{ 'is-covered': isCovered, 'ph-no-capture': own }">
      <img :src="picture" alt="" draggable="false" />
    </div>
    <div class="sample-side__text">
      <p v-if="isWordAsked" class="sample-side__word nd-sentence-ja" lang="ja">
        <span v-if="isRead && furigana.length > 0"><template v-for="(part, i) in furigana" :key="i"><ruby v-if="part.reading">{{ part.text }}<rt>{{ part.reading }}</rt></ruby><template v-else>{{ part.text }}</template></template></span>
        <span v-else>{{ word.headword }}</span>
        <UiBaseIcon v-if="back && isHeard" :path="mdiVolumeHigh" w="w-[18px]" h="h-[18px]" :size="18" class="sample-side__sound" />
      </p>
      <template v-if="back">
        <p v-if="facts.length > 0 || standing" class="sample-side__facts">
          <span v-for="{ id, text, lang } in facts" :key="id" :lang="lang">{{ text }}</span>
          <span v-if="standing"><StudyCardsDot :standing="standing" />{{ t(`study.cards.standing.${standing}`) }}</span>
        </p>
        <p v-if="meaning" class="sample-side__meaning">{{ meaning }}</p>
      </template>
      <p v-if="says === 'covered'" class="sample-side__covered">{{ t('study.review.showSentence') }}</p>
      <p v-else-if="says === 'sentence'" class="sample-side__sentence nd-sentence-ja" :class="{ 'ph-no-capture': own }" lang="ja"><span v-for="(run, i) in sentenceRuns" :key="i" :class="run.classes">{{ run.text }}</span></p>
      <template v-if="back">
        <p v-if="translation?.covered" class="sample-side__covered">{{ t('study.review.showTranslation') }}</p>
        <p v-else-if="translation?.html" class="sample-side__translation" v-html="translation.html" />
        <p v-else-if="translation" class="sample-side__translation ph-no-capture">{{ translation.text }}</p>
        <p v-if="kanji.length > 0" class="sample-side__facts">
          <span v-for="one in kanji" :key="one.character"><b lang="ja">{{ one.character }}</b> {{ one.meanings[0] }}</span>
        </p>
      </template>
      <UiBaseIcon v-if="!back && isHeard" :path="mdiVolumeHigh" w="w-5" h="h-5" :size="20" class="sample-side__sound" />
    </div>
  </div>
</template>

<style scoped>
.sample-side {
  display: flex;
  min-width: 0;
  flex-direction: column;
  text-align: center;
}

.sample-side__picture {
  flex-shrink: 0;
  overflow: hidden;
}

.sample-side__picture img {
  display: block;
  width: 100%;
  aspect-ratio: 2;
  object-fit: cover;
}

.sample-side__picture.is-covered img {
  filter: blur(14px);
  transform: scale(1.15);
}

.sample-side__text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 10px 12px 14px;
}

.sample-side__text > * {
  max-width: 100%;
}

.sample-side__word {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: calc(34px * var(--card-text));
  font-weight: 600;
  line-height: 1.5;
}

.sample-side__word > span:first-child {
  min-width: 0;
  overflow-wrap: anywhere;
}

.sample-side__word rt {
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-muted);
}

.sample-side__sound {
  flex-shrink: 0;
  color: var(--ink-muted);
}

.sample-side__facts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px 6px;
  font-size: 12px;
  line-height: 18px;
  color: var(--ink-muted);
}

.sample-side__facts > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-inline: 7px;
  border: 1px solid var(--line);
  border-radius: 5px;
}

.sample-side__facts b {
  font-weight: 600;
  color: var(--ink);
}

.sample-side :is(.sample-side__meaning, .sample-side__sentence, .sample-side__translation) {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
}

.sample-side__meaning {
  font-size: calc(15px * var(--card-text));
  line-height: 1.4;
}

.sample-side__sentence {
  font-size: calc(16px * var(--card-text));
  line-height: 1.5;
  color: var(--ink-muted);
}

.sample-side__sentence :deep(.nd-word-hit),
.sample-side__sentence .nd-word-hit {
  font-weight: 600;
  text-decoration: none;
  color: var(--ink);
}

.sample-side__translation,
.sample-side__covered {
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

.sample-side__covered {
  padding-inline: 10px;
  border-radius: 6px;
  background: var(--surface-lift);
}

@media (max-width: 640px) {
  .sample-side__text {
    padding-inline: 8px;
  }

  .sample-side__word {
    gap: 6px;
    font-size: calc(28px * var(--card-text));
  }

  .sample-side__meaning,
  .sample-side__sentence {
    font-size: calc(14px * var(--card-text));
  }
}
</style>
