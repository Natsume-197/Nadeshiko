<script setup lang="ts">
import { differenceId, nameOfVersion, type SaidWordChoice, type VersionDifference } from '~/utils/saidWords';
import ModelPlaces from './ModelPlaces.vue';
import ModelWord from './ModelWord.vue';

/** The words that two versions of our model read in another way: an admin says which of them is right. */
defineProps<{ differences: VersionDifference[] }>();
const emit = defineEmits<{ choose: [difference: VersionDifference, to: SaidWordChoice] }>();

const { t } = useI18n();
</script>

<template>
  <ModelPlaces :places="differences" :id-of="differenceId" @choose="(difference, to) => emit('choose', difference, to)">
    <template #words="{ place }">
      <ModelWord v-for="one in place.says" :key="one.version" :word="one.word" :is-name="one.isName" :is-doubt="one.isDoubt">{{ nameOfVersion(one.version) }}</ModelWord>
    </template>
    <template #answers="{ place }">
      <button v-for="{ version } in place.says" :key="version" type="button" class="nd-btn nd-btn-sm" :data-testid="`model-right-${version}`" @click="emit('choose', place, version)">
        {{ t('adminWords.right', { version: nameOfVersion(version) }) }}
      </button>
    </template>
  </ModelPlaces>
</template>
