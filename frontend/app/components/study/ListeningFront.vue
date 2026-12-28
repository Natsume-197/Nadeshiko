<script setup lang="ts">
import { mdiEarHearing, mdiSpeedometerSlow, mdiVolumeHigh } from '@mdi/js';

/** The front of a card by ear: the scene is heard, and nothing says what it is about. */
const props = defineProps<{ playing: boolean; failed: boolean; hasScene: boolean }>();
const emit = defineEmits<{ play: [speed: number] }>();

const { t } = useI18n();
const SLOW = 0.75;

/** What the card asks, or why there is nothing to hear. */
const line = computed(() => {
  if (!props.hasScene) return t('study.review.noScene');
  return t(props.failed ? 'study.listening.failed' : 'study.listening.question');
});
</script>

<template>
  <div class="listening" data-testid="study-listening">
    <p class="listening__label"><UiBaseIcon :path="mdiEarHearing" w="w-4" h="h-4" size="16" />{{ t('study.listening.label') }}</p>
    <button
      type="button"
      class="listening__play"
      :class="{ 'is-playing': playing }"
      :disabled="!hasScene"
      :aria-label="t('study.listening.play')"
      data-testid="study-listening-play"
      @click.stop="emit('play', 1)"
    >
      <UiBaseIcon :path="mdiVolumeHigh" w="w-12" h="h-12" size="48" />
    </button>
    <p class="listening__question" role="status">{{ line }}</p>
    <button type="button" class="nd-btn" :disabled="!hasScene" data-testid="study-listening-slower" @click.stop="emit('play', SLOW)">
      <UiBaseIcon :path="mdiSpeedometerSlow" w="w-5" h="h-5" size="18" />{{ t('study.listening.slower') }}
    </button>
  </div>
</template>

<style scoped>
.listening {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  padding: 32px 20px;
}

.listening__label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  color: var(--ink-muted);
}

.listening__play {
  display: grid;
  width: 128px;
  height: 128px;
  place-items: center;
  border: 2px solid var(--accent);
  border-radius: 50%;
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
  color: var(--accent);
  touch-action: manipulation;
}

.listening__play:disabled {
  opacity: 0.5;
  pointer-events: none;
}

.listening__play.is-playing {
  background: color-mix(in srgb, var(--accent) 24%, var(--surface));
}

/* A phone leaves the last button touched as if a pointer were over it, and it would look as if it still played. */
@media (hover: hover) {
  .listening__play:hover {
    background: color-mix(in srgb, var(--accent) 24%, var(--surface));
  }
}

.listening__question {
  font-size: 20px;
  font-weight: 600;
  text-align: center;
}
</style>
