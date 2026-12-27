<script setup lang="ts">
import { mdiClockCheckOutline, mdiMovieOpenPlayOutline, mdiSync, mdiVolumeHigh } from '@mdi/js';
import type { SdkSearchResponse, SearchResult } from '~/types/search';
import { resolveSearchResponse } from '~/utils/resolvers';

/** What studying here is like, for who is not signed in: a card as they would see it, and why it is worth it. */
const emit = defineEmits<{ start: [] }>();

/** A word that is said in every kind of show. */
const WORD = { text: '約束', reading: 'やくそく' };
const LONGEST = 24;

const { t, locale } = useI18n();
const { mediaName } = useMediaName();
const { playing, play } = useSceneAudio();

/** Null when there is none: the rest of the page says the same with words. */
const scene = shallowRef<SearchResult | null>();
onMounted(async () => {
  const body = { query: { search: WORD.text }, filters: { contentRating: ['SAFE'] }, take: 10, include: ['media'] };
  const found = await $fetch<SdkSearchResponse>('/v1/search', { method: 'POST', body, timeout: 8_000 }).catch(() => null);
  const scenes = (found ? resolveSearchResponse(found).results : []).filter(({ segment }) => {
    const { content } = segment.textJa;
    return segment.urls.imageUrl && content.includes(WORD.text) && content.length <= LONGEST;
  });
  scene.value = scenes[0] ?? null;
});
const parts = computed(() => scene.value?.segment.textJa.content.split(WORD.text) ?? []);
const translation = computed(() => {
  const segment = scene.value?.segment;
  return (locale.value === 'es' ? segment?.textEs : segment?.textEn)?.content;
});

const reasons = computed(() => [
  { id: 'scene', icon: mdiMovieOpenPlayOutline },
  { id: 'time', icon: mdiClockCheckOutline },
  { id: 'anki', icon: mdiSync },
]);
</script>

<template>
  <section class="welcome" data-testid="study-intro">
    <div>
      <p class="welcome__lead">{{ t('study.intro.text') }}</p>
      <ul class="welcome__reasons">
        <li v-for="reason in reasons" :key="reason.id">
          <span class="welcome__icon"><UiBaseIcon :path="reason.icon" size="22" /></span>
          {{ t(`study.intro.${reason.id}`) }}
        </li>
      </ul>
      <button type="button" class="nd-btn-accent welcome__start" data-testid="study-sign-in" @click="emit('start')">
        {{ t('study.intro.signIn') }}
      </button>
    </div>

    <div v-if="scene !== null" class="welcome__card">
      <div class="welcome__picture"><img v-if="scene" :src="scene.segment.urls.imageUrl" alt="" /></div>
      <div v-if="scene" class="welcome__face">
        <p class="welcome__word" lang="ja"><ruby>{{ WORD.text }}<rt>{{ WORD.reading }}</rt></ruby></p>
        <p class="welcome__meaning">{{ t('study.intro.meaning') }}</p>
        <p class="welcome__sentence" lang="ja">
          <template v-for="(part, i) in parts" :key="i"><strong v-if="i > 0">{{ WORD.text }}</strong>{{ part }}</template>
          <button type="button" class="nd-btn-ghost nd-btn-icon" :class="{ 'text-brand': playing }" :aria-label="t('study.intro.play', { word: WORD.text })" @click="play(scene.segment.urls.audioUrl)">
            <UiBaseIcon :path="mdiVolumeHigh" size="20" />
          </button>
        </p>
        <p v-if="translation" class="welcome__translation">{{ translation }}</p>
        <p class="welcome__from">{{ mediaName(scene.media) }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.welcome {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  gap: 32px;
}

.welcome__lead {
  max-width: 20ch;
  font-size: clamp(30px, 4vw, 46px);
  font-weight: 800;
  letter-spacing: -0.025em;
  line-height: 1.12;
  text-wrap: balance;
}

.welcome__reasons {
  display: flex;
  max-width: 56ch;
  flex-direction: column;
  gap: 16px;
  margin: 28px 0 32px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.welcome__reasons li {
  display: flex;
  align-items: center;
  gap: 14px;
}

.welcome__icon {
  display: grid;
  width: 28px;
  flex-shrink: 0;
  place-items: center;
  color: var(--accent-soft);
}

.welcome__start {
  height: 52px;
  padding-inline: 32px;
  font-size: 17px;
}

.welcome__card {
  width: 100%;
  max-width: 520px;
  margin-inline: auto;
}

.welcome__card {
  min-height: 480px;
}

.welcome__picture {
  overflow: hidden;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  background: var(--lift-strong);
}

.welcome__picture img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.welcome__face {
  padding: 20px 24px 22px;
  text-align: center;
}

.welcome__word {
  font-size: 38px;
  font-weight: 700;
  line-height: 1.3;
}

.welcome__word rt {
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-muted);
}

.welcome__meaning {
  font-size: 16px;
  color: var(--ink-muted);
}

.welcome__sentence {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 16px;
  font-size: 19px;
}

.welcome__sentence strong {
  font-weight: 700;
  color: var(--accent-soft);
}

.welcome__translation {
  font-size: 14px;
  color: var(--ink-muted);
}

.welcome__from {
  margin-top: 12px;
  font-size: 12px;
  color: var(--ink-muted);
}

@media (min-width: 960px) {
  .welcome {
    grid-template-columns: minmax(0, 1fr) minmax(0, 520px);
    gap: 64px;
    padding-block: 24px;
  }
}
</style>
