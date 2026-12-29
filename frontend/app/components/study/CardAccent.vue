<script setup lang="ts">
import { toHiragana } from '#shared/utils/wordEntry';
import type { PitchPatternView } from '~/utils/wordCard';

/** How the word is read, with a line over the kana that are high. Pressing it says it, when there is a recording. */
const props = defineProps<{
  pattern: PitchPatternView;
  /** The word is written in its own kana, which stay as they are. */
  asWritten?: boolean;
  playing?: boolean;
}>();
const emit = defineEmits<{ play: [url: string] }>();

const { t } = useI18n();
const inKana = (text: string) => (props.asWritten ? text : toHiragana(text));
</script>

<template>
  <component
    :is="pattern.audioUrl ? 'button' : 'span'"
    class="card-accent"
    :class="{ 'is-playing': playing }"
    :type="pattern.audioUrl ? 'button' : undefined"
    :title="pattern.source || (pattern.audioUrl ? t('tokenTooltip.playAudio') : undefined)"
    lang="ja"
    data-testid="study-accent"
    @click="pattern.audioUrl && ($event.stopPropagation(), emit('play', pattern.audioUrl))"
  ><i v-for="(mora, i) in pattern.morae" :key="i" :class="{ 'is-high': mora.high, 'is-rise': mora.high && i > 0 && !pattern.morae[i - 1]?.high, 'is-drop': mora.drop && pattern.downstep > 0 }">{{ inKana(mora.text) }}</i></component>
</template>

<style scoped>
.card-accent {
  display: inline-flex;
  font: inherit;
  color: inherit;
}

.card-accent i {
  padding: 2px 1px 0;
  border: 0 solid transparent;
  border-top-width: 2px;
  font-style: normal;
}

.card-accent .is-high {
  border-top-color: currentColor;
}

.card-accent .is-rise {
  border-inline-start: 2px solid currentColor;
}

.card-accent .is-drop {
  border-inline-end: 2px solid currentColor;
}

.card-accent.is-playing {
  opacity: 0.7;
}
</style>
