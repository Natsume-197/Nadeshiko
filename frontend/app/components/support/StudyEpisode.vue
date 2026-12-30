<script setup lang="ts">
import { mdiVolumeHigh } from '@mdi/js';
import { bocchiScene } from '~/utils/supportScenes';

/**
 * The words of the next episode, on /plus: each one with the scene of the episode where it is said, to see and to hear.
 * They are among the first words that a reader who knows the 2,000 most common ones would be taught for it.
 */
const { t, locale } = useI18n();
/** In Japanese the meaning would only say the word again. */
const showGloss = computed(() => locale.value !== 'ja');

const EPISODES = [
  {
    number: 4,
    words: [
      { id: 'promo', word: 'アー写', reading: 'アーしゃ', scene: '4/8c380d3e5c', line: ['', 'アー写', 'を撮ろう!'] },
      { id: 'idea', word: '思いつく', reading: 'おもいつく', scene: '4/fb3d9e27c1', line: ['な... 何も', '思いつか', 'ない...'] },
      { id: 'lyrics', word: '作詞', reading: 'さくし', scene: '4/c606d84d87', line: ['あった 中学のころ書いた', '作詞', 'ノート'] },
    ],
  },
  {
    number: 5,
    words: [
      { id: 'newSong', word: '新曲', reading: 'しんきょく', scene: '5/13425988e2', line: ['聞いてください ', '新曲', '“さよなら諭吉”'] },
      { id: 'audition', word: 'オーディション', reading: '', scene: '5/0e3c64f35a', line: ['', 'オーディション', '! ええ!'] },
      { id: 'mean', word: '意地悪', reading: 'いじわる', scene: '5/018f95b745', line: ['お姉ちゃんの', '意地悪', ''] },
    ],
  },
  {
    number: 6,
    words: [
      { id: 'streetShow', word: '路上ライブ', reading: 'ろじょうライブ', scene: '6/38cf5364a5', line: ['今から ここで ', '路上ライブ', 'をするんだよ'] },
      { id: 'alcohol', word: 'お酒', reading: 'おさけ', scene: '6/f0157ee0d5', line: ['お... ', 'お酒', ' 好きなんですね'] },
      { id: 'afterParty', word: '打ち上げ', reading: 'うちあげ', scene: '6/11905fc211', line: ['えーっと ', '打ち上げ', 'が 10時からだったから...'] },
    ],
  },
] as const;

const PICTURES = EPISODES.flatMap(({ words }) => words.map(({ scene }) => scene));

const episodeAt = ref(1);
const wordAt = ref(0);
const episode = computed(() => EPISODES[episodeAt.value] ?? EPISODES[1]);
const shown = computed(() => episode.value.words[wordAt.value] ?? episode.value.words[0]);

const { playing, play, stop: hush } = useSceneAudio();
const box = ref<HTMLElement | null>(null);
const { stop } = useDemoLoop(
  box,
  () => {
    wordAt.value = (wordAt.value + 1) % episode.value.words.length;
    if (wordAt.value === 0) episodeAt.value = (episodeAt.value + 1) % EPISODES.length;
  },
  3200,
);
function chooseEpisode(index: number) {
  stop();
  hush();
  episodeAt.value = index;
  wordAt.value = 0;
}
/** The reader pressed it, so it can sound. */
function chooseWord(index: number) {
  stop();
  wordAt.value = index;
  play(bocchiScene(shown.value.scene).sound);
}
onBeforeUnmount(hush);
</script>

<template>
  <li ref="box" class="perk-card perk-wide" data-testid="support-study-episode">
    <div class="lg:self-center">
      <div class="perk-head">
        <h3 class="perk-title">{{ t('support.study.episode.title') }}</h3>
        <span class="perk-example">{{ t('support.shared.example') }}</span>
      </div>
      <p class="perk-desc">{{ t('support.study.episode.about') }}</p>
    </div>

    <div class="perk-stage flex !h-auto min-w-0 flex-col gap-3 p-3">
      <div class="flex gap-1.5">
        <button
          v-for="({ number }, i) in EPISODES"
          :key="number"
          type="button"
          class="min-h-8 flex-1 rounded-full px-2 py-1 text-xs font-semibold transition-colors"
          :class="i === episodeAt ? 'bg-brand-solid text-on-accent' : 'bg-surface-lift text-ink-muted hover:text-ink'"
          :aria-pressed="i === episodeAt"
          :data-testid="`support-study-episode-${number}`"
          @click="chooseEpisode(i)"
        >
          {{ t('support.shared.episode', { n: number }) }}
        </button>
      </div>

      <button type="button" class="study-screen" :aria-label="t('support.study.episode.play', { word: shown.word })" data-testid="support-study-screen" @click="chooseWord(wordAt)">
        <!-- All of them are there, so that none is waited for when the word changes. -->
        <img v-for="scene in PICTURES" :key="scene" :src="bocchiScene(scene).picture" :class="scene === shown.scene && 'is-on'" alt="" width="960" height="540" loading="lazy" decoding="async" />
        <span class="absolute left-2.5 top-2.5 z-[1] rounded-full bg-[#000]/55 px-2.5 py-1 text-[11px] font-semibold">BOCCHI THE ROCK!</span>
        <span class="absolute right-2.5 top-2.5 z-[1] flex h-8 w-8 items-center justify-center rounded-full transition-colors" :class="playing ? 'bg-brand-solid' : 'bg-[#000]/55'"><UiBaseIcon :path="mdiVolumeHigh" :size="16" /></span>
        <span :key="shown.id" class="study-screen__said perk-swap">
          <span lang="ja" class="block text-balance text-base font-bold leading-snug [word-break:auto-phrase] sm:text-xl">{{ shown.line[0] }}<b class="inline-block rounded bg-brand-solid px-1">{{ shown.line[1] }}</b>{{ shown.line[2] }}</span>
          <span v-if="showGloss" class="mt-1 block text-pretty text-xs text-[#fff]/85 sm:text-sm">{{ t(`support.study.lines.${shown.id}`) }}</span>
        </span>
      </button>

      <ul :key="episode.number" class="grid gap-2 sm:grid-cols-3">
        <li v-for="({ id, word, reading }, i) in episode.words" :key="id" class="perk-swap min-w-0" :style="{ animationDelay: `${i * 60}ms` }">
          <button type="button" class="perk-sub flex h-full w-full items-baseline gap-2 px-3 py-2.5 text-start sm:flex-col sm:justify-center sm:gap-0.5" :aria-pressed="i === wordAt" data-testid="support-study-episode-word" @click="chooseWord(i)">
            <span lang="ja" class="max-w-full truncate text-base font-bold transition-colors" :class="i === wordAt ? 'text-brand' : 'text-ink'">{{ word }}</span>
            <span v-if="reading" lang="ja" class="max-w-full truncate text-[11px] text-ink-faint">{{ reading }}</span>
            <span v-if="showGloss" class="max-w-full truncate text-xs text-ink-muted max-sm:ms-auto">{{ t(`support.study.words.${id}`) }}</span>
          </button>
        </li>
      </ul>
    </div>
  </li>
</template>

<style scoped src="./perks.css"></style>
<style scoped>
.study-screen {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 0.75rem;
  background: #111;
  color: #fff;
}

.study-screen img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 0.5s ease;
}

.study-screen img.is-on {
  opacity: 1;
}

.study-screen::after {
  content: '';
  position: absolute;
  inset: 45% 0 0;
  background: linear-gradient(to top, rgb(0 0 0 / 0.82), transparent);
}

.study-screen__said {
  position: absolute;
  inset: auto 0.75rem 0.875rem;
  z-index: 1;
  display: block;
}

@media (max-width: 639px) {
  .study-screen {
    aspect-ratio: 4 / 3;
  }
}
</style>
