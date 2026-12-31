<script setup lang="ts">
import { buildSentencePath } from '~/utils/routes';
import type { SaidWordChange } from '~/utils/saidWords';

/** The sentences where our model changed a word, or would change it, with the word marked: the first `few`, and then all. */
const props = defineProps<{ change: Pick<SaidWordChange, 'surface' | 'sentences'>; few: number }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();

const whole = ref(false);
const shown = computed(() => (whole.value ? props.change.sentences : props.change.sentences.slice(0, props.few)));
</script>

<template>
  <div class="said" data-testid="study-said-sentences">
    <ul>
      <li v-for="one in shown" :key="`${one.segmentId}:${one.start}`">
        <NuxtLink :to="localePath(buildSentencePath(one.publicId))" target="_blank">
          <span lang="ja">{{ one.ja.slice(0, one.start) }}<mark>{{ change.surface }}</mark>{{ one.ja.slice(one.start + change.surface.length) }}</span>
          <small v-if="one.translation">{{ one.translation }}</small>
        </NuxtLink>
      </li>
    </ul>
    <button v-if="shown.length < change.sentences.length" type="button" class="said__all" data-testid="study-said-all" @click="whole = true">{{ t('study.cards.changed.all', { count: formatNumber(change.sentences.length) }) }}</button>
  </div>
</template>

<style scoped>
.said a {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding-block: 7px;
  font-size: 15px;
}

.said a:hover span {
  text-decoration: underline;
  text-decoration-color: var(--ink-faint);
  text-underline-offset: 4px;
}

.said small {
  font-size: 13px;
  color: var(--ink-faint);
}

.said mark {
  font-weight: 600;
  color: var(--ink);
  background: color-mix(in srgb, var(--study-learn) 24%, transparent);
}

.said__all {
  padding-block: 8px;
  font-size: 14px;
  color: var(--ink-muted);
}

.said__all:hover {
  color: var(--ink);
}
</style>
