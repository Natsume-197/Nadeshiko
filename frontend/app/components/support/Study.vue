<script setup lang="ts">
import { mdiCheck, mdiClose, mdiHistory } from '@mdi/js';

/**
 * The study area on /plus, for who has never seen it: a card that works as a real one says what it is, and it is free;
 * under it, what Plus adds, each with a demo of its own. The scenes are real.
 */
const { t, locale } = useI18n();
/** In Japanese the meaning would only say the word again. */
const showGloss = computed(() => locale.value !== 'ja');

const SHOW = 'BOCCHI THE ROCK!';

/** `scene` names its frame and its translation, which are the ones of the search above. */
const CARDS = [
  { id: 'courage', scene: 'refuse', before: '断る', word: '勇気', after: 'があるなら コミュ症してない', reading: 'ゆうき', show: SHOW },
  { id: 'master', scene: 'kyouTrain', before: '', word: '師匠', after: '! 今日も帰りに修行しよ!', reading: 'ししょう', show: 'HINAMATSURI' },
  { id: 'neverMiss', scene: 'kyouNailing', before: '今日は', word: '百発百中', after: 'だよ!', reading: 'ひゃっぱつひゃくちゅう', show: 'HINAMATSURI' },
] as const;
const cardAt = ref(0);
const card = computed(() => CARDS[cardAt.value % CARDS.length] ?? CARDS[0]);
const isRevealed = ref(false);
/** When the last one comes back, said until the next answer is seen. */
const comesBack = ref<'days' | 'minutes' | null>(null);
function reveal() {
  comesBack.value = null;
  isRevealed.value = true;
}
function answer(back: 'days' | 'minutes') {
  comesBack.value = back;
  isRevealed.value = false;
  cardAt.value += 1;
}
</script>

<template>
  <section id="study" class="supporters-band scroll-mt-16" data-testid="support-study">
    <i18n-t keypath="support.study.headline" tag="h2" scope="global" data-reveal class="text-center text-3xl font-bold leading-tight tracking-[-0.03em] text-ink md:text-[2.6rem]">
      <template #accent>
        <span class="text-brand">{{ t('support.study.headlineAccent') }}</span>
      </template>
    </i18n-t>
    <p data-reveal class="mx-auto mt-5 max-w-xl text-pretty text-center text-[17px] leading-relaxed text-ink-muted" style="--reveal-step: 1">
      {{ t('support.study.body') }}
    </p>

    <ul class="mt-12 grid gap-5">
      <!-- What studying is here: a card to answer -->
      <li class="perk-card perk-wide" data-reveal data-testid="support-study-card">
        <div class="lg:self-center">
          <div class="perk-head">
            <h3 class="perk-title">{{ t('support.study.card.title') }}</h3>
            <span class="perk-example">{{ t('support.limits.free') }}</span>
          </div>
          <p class="perk-desc">{{ t('support.study.card.about') }}</p>
        </div>
        <div class="perk-stage flex !h-auto min-w-0 flex-col items-center p-4 sm:px-6">
          <div class="relative w-full max-w-sm">
            <!-- The cards that wait under the one on top. -->
            <span class="perk-sub absolute inset-x-6 -bottom-4 top-4 opacity-40" aria-hidden="true" />
            <span class="perk-sub absolute inset-x-3 -bottom-2 top-2 opacity-70" aria-hidden="true" />
            <article :key="cardAt" class="perk-sub perk-swap relative overflow-hidden" aria-live="polite">
              <img :src="`/assets/supporters/smart/${card.scene}.webp`" alt="" width="480" height="270" loading="lazy" class="aspect-[2/1] w-full object-cover object-[50%_60%]" />
              <div class="flex min-h-[8.25rem] flex-col items-center justify-center px-4 py-4 text-center">
                <p lang="ja" class="text-balance text-xl font-medium leading-snug text-ink [word-break:auto-phrase]">
                  {{ card.before }}<b class="text-brand" data-testid="support-study-word">{{ card.word }}</b>{{ card.after }}
                </p>
                <div v-if="isRevealed" class="perk-swap mt-2.5" data-testid="support-study-answer">
                  <p class="text-lg font-bold text-ink">
                    <span lang="ja">{{ card.reading }}</span>
                    <template v-if="showGloss"> · {{ t(`support.study.words.${card.id}`) }}</template>
                  </p>
                  <p v-if="showGloss" class="mt-0.5 text-sm text-ink-muted">{{ t(`support.smartSearch.demo.${card.scene}`) }}</p>
                </div>
                <p v-else class="mt-1.5 text-xs text-ink-faint">{{ card.show }}</p>
              </div>
            </article>
            <p class="absolute inset-x-0 top-3 z-[2] flex justify-center px-3 text-center" role="status" data-testid="support-study-back">
              <span v-if="comesBack" :key="cardAt" class="perk-swap flex items-center gap-1.5 rounded-full bg-[#000]/70 px-3 py-1.5 text-xs font-semibold text-[#fff] backdrop-blur-sm"><UiBaseIcon :path="mdiHistory" :size="15" />{{ t(`support.study.card.${comesBack}`) }}</span>
            </p>
          </div>
          <div class="mt-8 grid w-full max-w-sm gap-2" :class="isRevealed && 'grid-cols-2'">
            <template v-if="isRevealed">
              <button type="button" class="study-answer is-bad" data-testid="support-study-failed" @click="answer('minutes')">
                <UiBaseIcon :path="mdiClose" :size="18" class="shrink-0" />{{ t('study.review.failed') }}
              </button>
              <button type="button" class="study-answer is-good" data-testid="support-study-knew" @click="answer('days')">
                <UiBaseIcon :path="mdiCheck" :size="18" class="shrink-0" />{{ t('study.review.knew') }}
              </button>
            </template>
            <button v-else type="button" class="study-answer !text-on-accent bg-brand-solid" data-testid="support-study-reveal" @click="reveal">{{ t('study.review.showAnswer') }}</button>
          </div>
        </div>
      </li>

      <SupportStudyScenes data-reveal />
      <SupportStudyEpisode data-reveal />
    </ul>
  </section>
</template>

<style scoped src="./perks.css"></style>
<style scoped>
.study-answer {
  display: flex;
  min-height: 2.75rem;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  border-radius: 9999px;
  border: 1px solid transparent;
  padding: 0.5rem;
  font-size: 0.875rem;
  white-space: nowrap;
  font-weight: 600;
  color: var(--ink);
  transition: background-color 0.15s;
}

/* The colours of the real answer buttons. */
.study-answer.is-bad {
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}

.study-answer.is-bad:hover {
  background: color-mix(in srgb, var(--accent) 20%, var(--surface));
}

.study-answer.is-good {
  border-color: color-mix(in srgb, #2f9e63 55%, transparent);
  background: color-mix(in srgb, #2f9e63 16%, var(--surface));
}

.study-answer.is-good:hover {
  background: color-mix(in srgb, #2f9e63 24%, var(--surface));
}
</style>
