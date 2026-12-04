<script setup lang="ts">
import { mdiPause, mdiPlay } from '@mdi/js';
import type { SearchResult } from '~/types/search';

/**
 * PROTOTYPE (task 57): one real sentence in a grammar lesson, always with its scene.
 * - `scene`: the screenshot on top, the sentence under it (the lead and the "in scenes" grid).
 * - `row`: a small screenshot beside the sentence (structure rows).
 * - `quote`: a medium screenshot beside a larger sentence, set into the explanation.
 * The grammar is marked like a highlighter stroke, in the ink colour: no red text, no underline.
 */
const props = defineProps<{
  result: SearchResult;
  variant?: 'scene' | 'row' | 'quote';
  size?: 'large' | 'normal';
  playing?: boolean;
  episodeLabel: string;
  playLabel: string;
}>();
defineEmits<{ play: [] }>();

const { locale } = useI18n();

const translation = computed(
  () =>
    (locale.value === 'es' ? props.result.segment.textEs?.content : props.result.segment.textEn?.content) ??
    props.result.segment.textEn?.content ??
    '',
);
const source = computed(() => {
  const media = props.result.media;
  const name = media?.nameEn || media?.nameRomaji || media?.nameJa || '';
  return props.result.segment.episode ? `${name} · ${props.episodeLabel} ${props.result.segment.episode}` : name;
});
const image = computed(() => props.result.segment.urls?.imageUrl ?? null);
</script>

<template>
  <figure class="gs" :class="[`gs--${variant ?? 'scene'}`, { 'gs--large': size === 'large' }]">
    <button type="button" class="gs__shot" :aria-label="playLabel" @click="$emit('play')">
      <img v-if="image" :src="image" alt="" class="gs__img" loading="lazy" />
      <span class="gs__play" :class="{ 'is-playing': playing }" aria-hidden="true">
        <UiBaseIcon :path="playing ? mdiPause : mdiPlay" :size="variant === 'row' ? 16 : 20" />
      </span>
    </button>
    <figcaption class="gs__text">
      <div class="gs__ja" lang="ja">
        <SearchSegmentTokenText
          v-if="result.segment.textJa.tokens"
          :tokens="result.segment.textJa.tokens as never"
          :highlight="result.segment.textJa.highlight ?? undefined"
          :result="result"
        />
        <span v-else>{{ result.segment.textJa.content }}</span>
      </div>
      <p class="gs__tr">{{ translation }}</p>
      <p class="gs__source">{{ source }}</p>
    </figcaption>
  </figure>
</template>

<style scoped>
.gs {
  margin: 0;
  min-width: 0;
}

.gs__shot {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  overflow: hidden;
  aspect-ratio: 16 / 9;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--ink) 10%, transparent);
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  cursor: pointer;
}

.gs__shot:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.gs__shot::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(to top, rgb(0 0 0 / 0.38) 0%, transparent 48%);
  opacity: 0.75;
  transition: opacity 0.2s ease;
}

.gs__shot:hover::after {
  opacity: 1;
}

.gs__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}

.gs__shot:hover .gs__img {
  transform: scale(1.035);
}

.gs__play {
  position: absolute;
  left: 10px;
  bottom: 10px;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: 1px solid rgb(255 255 255 / 0.22);
  border-radius: 50%;
  background: rgb(18 18 20 / 0.76);
  backdrop-filter: blur(8px);
  color: #fff;
  box-shadow: 0 2px 10px rgb(0 0 0 / 0.32);
  transition:
    transform 0.14s ease,
    background-color 0.14s ease,
    border-color 0.14s ease,
    box-shadow 0.14s ease;
}

.gs__play.is-playing {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 32%, transparent);
}

.gs__ja {
  font-size: 15.5px;
  font-weight: 500;
  line-height: 1.85;
  color: var(--ink);
}

/* The grammar in the accent, nothing else: no underline, no fill. */
.gs__ja :deep(.token--match),
.gs__ja :deep(.token--compound) {
  color: var(--accent);
  font-weight: 600;
  text-decoration: none;
  border-bottom: 0;
  background: none;
}

.gs__tr {
  margin-top: 3px;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.gs__source {
  margin-top: 5px;
  font-size: 11.5px;
  letter-spacing: 0.01em;
  color: var(--ink-faint);
}

/* Scene: screenshot on top. */
.gs--scene .gs__text {
  padding: 11px 2px 0;
}

.gs--large .gs__shot {
  border-radius: 16px;
}

.gs--large .gs__ja {
  font-size: 18px;
}

.gs--large .gs__tr {
  font-size: 14px;
}

.gs--large .gs__play {
  left: 12px;
  bottom: 12px;
  width: 40px;
  height: 40px;
}

/* Row: compact real clip beside the formula inside the Structure card. */
.gs--row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.gs--row .gs__shot {
  flex-shrink: 0;
  width: 96px;
  border-radius: 7px;
}

.gs--row .gs__play {
  left: 5px;
  bottom: 5px;
  width: 24px;
  height: 24px;
}

.gs--row .gs__ja {
  font-size: 14px;
  line-height: 1.7;
}

.gs--row .gs__tr {
  margin-top: 2px;
  font-size: 12.5px;
}

.gs--row .gs__source {
  margin-top: 3px;
  font-size: 11px;
}

/* Quote: nested soft sub-card inside the explanation card, like Bunpro's example blocks. */
.gs--quote {
  display: grid;
  grid-template-columns: 168px minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding: 14px 16px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--ink) 4%, transparent);
}

.gs--quote .gs__shot {
  border-radius: 8px;
}

.gs--quote .gs__ja {
  font-size: 16px;
}

.gs__shot:hover .gs__play {
  transform: scale(1.06);
  background: var(--accent);
  border-color: var(--accent);
}

@media (max-width: 640px) {
  .gs--quote {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }

  .gs--row .gs__shot {
    width: 88px;
  }

  .gs--large .gs__ja {
    font-size: 17px;
  }
}
</style>
