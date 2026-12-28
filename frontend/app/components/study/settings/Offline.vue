<script setup lang="ts">
import { posthog } from '~/utils/posthogClient';
import { dayNames } from '~/utils/studyStats';

/** Whether this device keeps the cards of the next days, and what it has of them. */
const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const account = userStore();
const { status, kept, whole, look, refresh, turnOn, turnOff } = useOfflineStudy();

onMounted(() => void look());

const isOn = computed({
  get: () => status.value !== 'off',
  set: (on) => {
    posthog.capture('study_offline_changed', { on });
    void (on ? turnOn() : turnOff());
  },
});

const note = computed(() => {
  if (status.value === 'off') return '';
  if (status.value === 'failed') return t('study.offline.failed');
  if (!kept.value) return status.value === 'saving' ? t('study.offline.starting') : '';
  const { cards, until, bytes } = kept.value;
  if (cards === 0) return t('study.offline.none');
  const count = formatNumber(cards);
  if (status.value === 'saving') return t('study.offline.saving', { done: formatNumber(whole.value), count }, cards);
  const day = dayNames(locale.value).long(until);
  const size = new Intl.NumberFormat(locale.value, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 0 });
  return t('study.offline.ready', { count, day, size: size.format(Math.max(1, bytes / 1_000_000)) }, cards);
});
</script>

<template>
  <!-- Nobody keeps on their own device the cards of the account they are looking into. -->
  <StudySettingsRow v-if="!account.isImpersonating" :name="t('study.offline.name')">
    <template #note>
      <small role="status" data-testid="study-offline-note">
        {{ note }}
        <button v-if="status === 'failed'" type="button" class="offline__retry" @click="refresh()">{{ t('study.review.retry') }}</button>
      </small>
    </template>
    <StudySwitch v-model="isOn" :label="t('study.offline.name')" data-testid="study-set-offline" />
  </StudySettingsRow>
</template>

<style scoped>
.offline__retry {
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
