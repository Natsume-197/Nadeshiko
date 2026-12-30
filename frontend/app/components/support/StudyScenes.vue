<script setup lang="ts">
import { mdiCheck, mdiPlus } from '@mdi/js';
import { bocchiScene } from '~/utils/supportScenes';

/**
 * Useful words first, on /plus: every word that is learned lights up the scenes that only lacked it. All of it is real
 * for BOCCHI THE ROCK! and a reader who knows the 2,000 most common words: the words are among the first that Plus
 * teaches them, each one is the only word they miss in its scenes, and the figures are what the site works out.
 */
const { t, locale } = useI18n();
const { formatNumber, formatPercent } = useFormat();
/** In Japanese the meaning would only say the word again. */
const showGloss = computed(() => locale.value !== 'ja');

const WORDS = [
  { id: 'nickname', word: 'あだ名' },
  { id: 'design', word: 'デザイン' },
  { id: 'super', word: 'めっちゃ' },
] as const;
type WordId = (typeof WORDS)[number]['id'];

/** Two for each word, spread over the wall. */
const SCENES: Array<{ id: string; needs: WordId; frame: string; before: string; word: string; after: string }> = [
  { id: 'notNickname', needs: 'nickname', frame: '1/77f6ba4213', before: 'それ ', word: 'あだ名', after: 'じゃなくない?' },
  { id: 'decideDesign', needs: 'design', frame: '7/2bbbdc4df6', before: 'それじゃ Tシャツの', word: 'デザイン', after: ' 決めよう!' },
  { id: 'superCool', needs: 'super', frame: '8/e09f73b272', before: '', word: 'めっちゃ', after: ' かっこよかった!' },
  { id: 'weirdNickname', needs: 'nickname', frame: '2/55ef0025d4', before: 'お姉ちゃんも 適当な ', word: 'あだ名', after: ' 付けないでよ' },
  { id: 'goodAtDesign', needs: 'design', frame: '7/e336a2b4c7', before: 'あたし ', word: 'デザイン', after: 'とか得意なのだ' },
  { id: 'superGood', needs: 'super', frame: '9/11dbec9edf', before: '', word: 'めっちゃ', after: 'いい感じです' },
];

/** The first one is there from the start: what a word does is seen before anything moves. */
const learned = ref<ReadonlySet<WordId>>(new Set([WORDS[0].id]));
const understood = computed(() => SCENES.filter((scene) => learned.value.has(scene.needs)).length);
function toggle(id: WordId) {
  const next = new Set(learned.value);
  if (!next.delete(id)) next.add(id);
  learned.value = next;
}

const box = ref<HTMLElement | null>(null);
const { stop } = useDemoLoop(
  box,
  () => {
    const next = WORDS.find(({ id }) => !learned.value.has(id));
    if (next) toggle(next.id);
    else learned.value = new Set();
  },
  1800,
);
function choose(id: WordId) {
  stop();
  toggle(id);
}
</script>

<template>
  <li ref="box" class="perk-card perk-wide" data-testid="support-study-scenes">
    <div class="lg:self-center">
      <div class="perk-head">
        <h3 class="perk-title">{{ t('support.study.scenes.title') }}</h3>
        <span class="perk-example">{{ t('support.shared.example') }}</span>
      </div>
      <p class="perk-desc">
        {{
          t('support.study.scenes.about', {
            known: formatNumber(2000),
            share: formatPercent(0.8),
            show: 'BOCCHI THE ROCK!',
            useful: formatNumber(812),
            said: formatNumber(1076),
          })
        }}
      </p>
    </div>

    <div class="perk-stage flex !h-auto min-w-0 flex-col gap-3 p-3">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="{ id, word } in WORDS"
          :key="id"
          type="button"
          class="flex min-h-8 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors"
          :class="learned.has(id) ? 'bg-brand-solid text-on-accent' : 'bg-surface-lift text-ink-muted hover:text-ink'"
          :aria-pressed="learned.has(id)"
          :data-testid="`support-study-word-${id}`"
          @click="choose(id)"
        >
          <UiBaseIcon :path="learned.has(id) ? mdiCheck : mdiPlus" w="w-3.5" h="h-3.5" :size="14" />
          <span lang="ja">{{ word }}</span>
          <span v-if="showGloss" class="font-normal">{{ t(`support.study.words.${id}`) }}</span>
        </button>
      </div>

      <ul class="grid grid-cols-2 gap-2">
        <li
          v-for="(scene, i) in SCENES"
          :key="scene.id"
          class="study-tile"
          :class="learned.has(scene.needs) && 'is-on'"
          :style="{ '--wait': `${Math.floor(i / 2) * 110}ms` }"
          data-testid="support-study-tile"
        >
          <img :src="bocchiScene(scene.frame).picture" alt="" width="960" height="540" loading="lazy" decoding="async" />
          <div class="study-tile__said">
            <p lang="ja">{{ scene.before }}<b>{{ scene.word }}</b>{{ scene.after }}</p>
            <p v-if="showGloss" class="study-tile__gloss max-sm:hidden">{{ t(`support.study.lines.${scene.id}`) }}</p>
          </div>
        </li>
      </ul>

      <div class="perk-sub flex items-center gap-3 px-3.5 py-3">
        <p class="shrink-0 text-xs font-semibold tabular-nums text-ink" data-testid="support-study-understood">{{ t('support.study.scenes.understood', { count: understood, total: SCENES.length }) }}</p>
        <span class="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-lift">
          <span class="block h-full rounded-full bg-brand-solid transition-[width] duration-700" :style="{ width: `${(understood / SCENES.length) * 100}%` }" />
        </span>
      </div>
    </div>
  </li>
</template>

<style scoped src="./perks.css"></style>
<style scoped>
.study-tile {
  position: relative;
  aspect-ratio: 15 / 8;
  overflow: hidden;
  border-radius: 0.75rem;
  background: #111;
}

.study-tile img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: grayscale(1) brightness(0.35);
  transform: scale(1.06);
  transition:
    filter 0.6s ease var(--wait),
    transform 0.8s cubic-bezier(0.22, 1, 0.36, 1) var(--wait);
}

.study-tile.is-on img {
  filter: none;
  transform: none;
}

.study-tile__said {
  position: absolute;
  inset: auto 0 0;
  padding: 2rem 0.625rem 0.5rem;
  background: linear-gradient(to top, rgb(0 0 0 / 0.82), rgb(0 0 0 / 0.45) 55%, transparent);
  font-size: 0.8125rem;
  font-weight: 600;
  line-height: 1.35;
  text-wrap: balance;
  word-break: auto-phrase;
  color: rgb(255 255 255 / 0.5);
  transition: color 0.5s ease var(--wait);
}

.study-tile.is-on .study-tile__said {
  color: #fff;
}

/* The word they do not know yet is a smudge in the sentence. */
.study-tile__said b {
  display: inline-block;
  border-radius: 0.25rem;
  padding: 0 0.1875rem;
  filter: blur(4px);
  transition:
    filter 0.5s ease var(--wait),
    background-color 0.5s ease var(--wait);
}

.study-tile.is-on b {
  background: rgb(var(--c-brand-solid));
  filter: none;
}

.study-tile__gloss {
  overflow: hidden;
  margin-top: 0.125rem;
  font-size: 0.6875rem;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0;
  transition: opacity 0.5s ease var(--wait);
}

.study-tile.is-on .study-tile__gloss {
  opacity: 0.85;
}

@media (max-width: 639px) {
  .study-tile {
    aspect-ratio: 4 / 3;
  }

  .study-tile__said {
    padding: 1.5rem 0.5rem 0.4375rem;
    font-size: 0.75rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .study-tile * {
    transition: none;
  }
}
</style>
