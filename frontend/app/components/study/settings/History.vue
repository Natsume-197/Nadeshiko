<script setup lang="ts">
/** The question before the whole history of the reader is cleared. */
defineProps<{ form: string; /** They have a deck of their Anki here. */ anki: boolean }>();
const emit = defineEmits<{ forget: [] }>();

const { t } = useI18n();
</script>

<template>
  <form :id="form" class="history" @submit.prevent="emit('forget')">
    <p>{{ t('study.history.empties') }}</p>
    <p>{{ t('study.history.stays') }}</p>
    <p v-if="anki">{{ t('study.history.inAnki') }}</p>
  </form>
</template>

<style scoped>
.history {
  display: grid;
  gap: 12px;
  font-size: 15px;
  line-height: 1.5;
}
</style>
