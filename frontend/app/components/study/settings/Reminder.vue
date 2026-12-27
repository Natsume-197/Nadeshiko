<script setup lang="ts">
import { useEventListener } from '@vueuse/core';
import { handleApiError } from '~/utils/apiError';
import { deviceTimeZone, type StudySettings, type StudySettingsPatch } from '~/utils/study';
import { reminderApi, type ReminderState } from '~/utils/studyReminder';

/** One notice a day: at what time, and whether by email too. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch] }>();

const { t } = useI18n();
const localePath = useLocalePath();
const account = userStore();
const { reminders } = useStudyChoices();

const state = shallowRef<ReminderState | null>(null);
const saving = ref(false);

const reminder = computed(() => props.settings.options.reminder);
/** Null is without it. */
const hour = computed({
  get: () => reminder.value?.hour ?? null,
  set: (at) => {
    // The hour is one of their clock: a reader who has saved nothing yet has none here.
    const { autoTimeZone } = props.settings.options;
    emit('save', {
      options: { reminder: at === null ? null : { hour: at } },
      ...(at !== null && autoTimeZone ? { timeZone: deviceTimeZone() } : {}),
    });
  },
});

/** The notification settings show the same switches, from what this tab knows of the account. */
function show(next: ReminderState) {
  state.value = next;
  account.preferences = {
    ...account.preferences,
    productEmails: {
      ...account.preferences.productEmails,
      enabled: next.emails,
      ...(next.emails ? { study: next.email } : {}),
    },
  };
}

async function look() {
  if (!reminder.value || saving.value) return;
  try {
    const next = await reminderApi.state();
    if (!saving.value) show(next);
  } catch (error) {
    handleApiError('study:reminder-failed', error, { toastKey: false });
  }
}
onMounted(look);
watch(() => reminder.value !== null, look);
// They may come back from the link in an email, or from the notification settings.
useEventListener('focus', look);

async function setEmail(email: boolean) {
  if (saving.value) return;
  saving.value = true;
  try {
    show(await reminderApi.setEmail(email, Number(account.userId)));
  } catch (error) {
    handleApiError('study:reminder-email-failed', error);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <StudySettingsRow :name="t('study.reminder.name')">
    <template v-if="reminder && state?.quiet" #note><small data-testid="study-reminder-quiet">{{ t('study.reminder.quiet') }}</small></template>
    <StudySelect v-model="hour" :options="reminders(hour)" :name="t('study.reminder.name')" test-id="study-set-reminder" />
  </StudySettingsRow>
  <StudySettingsRow v-if="reminder && state" :name="t('study.reminder.email')">
    <template v-if="!state.emails || !state.site" #note>
      <small data-testid="study-reminder-off">
        <template v-if="!state.site">{{ t('study.reminder.siteOff') }} </template>
        <template v-if="!state.emails">{{ t('study.reminder.emailsOff') }} </template>
        <NuxtLink :to="localePath('/user/notifications')" class="reminder__link">{{ t('study.reminder.channels') }}</NuxtLink>
      </small>
    </template>
    <StudySwitch :model-value="state.email" :label="t('study.reminder.email')" :disabled="saving || !state.emails" data-testid="study-set-reminder-email" @update:model-value="setEmail" />
  </StudySettingsRow>
</template>

<style scoped>
.reminder__link {
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
