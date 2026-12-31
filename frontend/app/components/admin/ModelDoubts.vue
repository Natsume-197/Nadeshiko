<script setup lang="ts">
import { mdiArrowRight } from '@mdi/js';
import { type SaidWordChange, type SaidWordChoice, saidWordId, type SaidWordVersion } from '~/utils/saidWords';
import ModelPlaces from './ModelPlaces.vue';
import ModelWord from './ModelWord.vue';

/** The words that our model would change and was not sure enough to: an admin says of each one what is said there. */
defineProps<{ doubts: SaidWordChange[]; version: SaidWordVersion }>();
const emit = defineEmits<{ choose: [doubt: SaidWordChange, to: SaidWordChoice] }>();

const { t } = useI18n();
</script>

<template>
  <ModelPlaces :places="doubts" :id-of="saidWordId" @choose="(doubt, to) => emit('choose', doubt, to)">
    <template #words="{ place }">
      <ModelWord v-if="place.before" :word="place.before" is-quiet><span class="sr-only">{{ t('adminWords.today') }}</span></ModelWord>
      <ModelWord :word="place.now" :is-name="place.isName">
        <UiBaseIcon :path="mdiArrowRight" w="w-4" h="h-4" :size="16" />
        <span class="sr-only">{{ t('adminWords.says') }}</span>
      </ModelWord>
    </template>
    <template #answers="{ place }">
      <button type="button" class="nd-btn nd-btn-sm yes" data-testid="model-doubt-change" @click="emit('choose', place, version)">{{ t('adminWords.change') }}</button>
      <button type="button" class="nd-btn nd-btn-sm" data-testid="model-doubt-keep" @click="emit('choose', place, 'before')">{{ t('adminWords.keep') }}</button>
    </template>
  </ModelPlaces>
</template>

<style scoped>
.nd-btn.yes {
  border-color: transparent;
  color: color-mix(in srgb, var(--accent) 65%, var(--ink));
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}

.nd-btn.yes:hover {
  background: color-mix(in srgb, var(--accent) 26%, transparent);
}
</style>
