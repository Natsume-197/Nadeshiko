<script setup lang="ts">
/** The pictures and sounds of the reader's own cards, while they come: on every page of the study area. */
const { t } = useI18n();
const { formatNumber } = useFormat();
const { sending } = useStudyFiles();
const count = computed(() => {
  const { done = 0, total } = sending.value ?? {};
  return total ? t('study.import.media.count', { done: formatNumber(done), total: formatNumber(total) }) : '';
});

/** Said until the reader goes to another page. */
const areHere = ref(false);
watch(sending, (now, before) => {
  areHere.value = !now && Boolean(before?.total) && before?.done === before?.total;
});
</script>

<template>
  <div class="files-coming" :class="{ 'is-on': sending || areHere }">
    <!-- Always here, so that a screen reader says when they begin and when they are here. -->
    <p role="status">
      <template v-if="sending"><strong>{{ t('study.import.media.coming') }}</strong> {{ t('study.import.media.stay') }}</template>
      <strong v-else-if="areHere">{{ t('study.import.media.here') }}</strong>
    </p>
    <template v-if="sending">
      <progress
        class="nd-progress"
        :value="sending.total ? sending.done / sending.total : undefined"
        max="1"
        :aria-label="t('study.import.media.coming')"
        data-testid="study-files-coming"
      />
      <p v-if="count" class="files-coming__count">{{ count }}</p>
    </template>
  </div>
</template>

<style scoped>
.files-coming.is-on {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin-bottom: var(--study-gap);
  font-size: 14px;
  color: var(--ink-muted);
}

.files-coming strong {
  font-weight: 600;
  color: var(--ink);
}

.files-coming__count {
  font-variant-numeric: tabular-nums;
}

.files-coming progress {
  height: 4px;
  flex: 1 1 160px;
}

</style>
