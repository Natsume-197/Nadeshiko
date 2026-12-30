<script setup lang="ts">
import { mdiAlertCircleOutline } from '@mdi/js';
import type { ImportProblem } from '~/composables/useStudyImport';
import { isSafariBrowser } from '~/utils/ankiAddress';
import { ANKI_REMEDIES, isRefusal } from '~/utils/studyImport/ankiRefusal';

/** Why the cards could not be read, and what the reader can do about it. */
const props = defineProps<{ problem: ImportProblem; app: string; /** A deck of Anki that someone else made. */ downloaded?: boolean }>();
/** With an Anki that cannot be read, a file is the way. */
const emit = defineEmits<{ file: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();

const refusal = computed(() => (isRefusal(props.problem) ? props.problem : null));
/** Safari lets no site talk to a program of the computer. */
const isSafari = computed(() => refusal.value === 'unreachable' && isSafariBrowser(navigator.userAgent));
const remedies = computed(() => (refusal.value && !isSafari.value ? ANKI_REMEDIES[refusal.value] : []));

const title = computed(() => {
  const { problem } = props;
  // Who downloaded it has no steps to go through again, and cannot export less of it.
  if (props.downloaded && (problem === 'unknown' || problem === 'tooBig')) return t(`study.import.downloaded.${problem}`);
  if (!refusal.value) return t(`study.import.problem.${problem}`, { app: props.app });
  if (isSafari.value) return t('accountSettings.anki.safariHttpWarningTitle');
  if (refusal.value === 'browser' || refusal.value === 'key') return t(`study.import.refused.${refusal.value}`);
  return t(`accountSettings.anki.connectFailure.${refusal.value}.title`);
});
const site = window.location.origin;

const root = useTemplateRef<HTMLElement>('root');
onMounted(async () => {
  // Once the title of the page has the focus, which can be far above.
  await nextTick();
  root.value?.scrollIntoView({ block: 'nearest' });
});
</script>

<template>
  <div ref="root" class="import-problem" role="alert" data-testid="study-import-problem">
    <UiBaseIcon :path="mdiAlertCircleOutline" w="w-5" h="h-5" :size="20" class="import-problem__icon" />
    <div class="import-problem__text">
      <p>{{ title }}</p>
      <template v-if="refusal">
        <ul v-if="remedies.length > 0">
          <li v-for="remedy in remedies" :key="remedy">{{ t(`study.import.remedy.${remedy}`, { site }) }}</li>
        </ul>
        <NuxtLink v-else :to="localePath('/user/sync')" class="import-problem__link">{{ t('study.import.live.help') }}</NuxtLink>
        <p>{{ t('study.import.live.orFile') }}</p>
        <button type="button" class="nd-btn nd-study-btn" data-testid="study-import-use-file" @click="emit('file')">
          {{ t('study.import.file.choose') }}
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.import-problem {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink);
}

.import-problem__icon {
  flex-shrink: 0;
  color: var(--study-learn);
}

.import-problem__text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  overflow-wrap: anywhere;
}

.import-problem__text ul {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-inline-start: 18px;
  color: var(--ink-muted);
  list-style: disc;
}

.import-problem__link {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.import-problem__text button {
  height: 36px;
  padding-inline: 16px;
  border-radius: 8px;
}
</style>
