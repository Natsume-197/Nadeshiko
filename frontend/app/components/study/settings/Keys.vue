<script setup lang="ts">
import type { StudyKey, StudySettings, StudySettingsPatch } from '~/utils/study';
import { keyLabel, keyName, keyRows, withKey } from '~/utils/studyKeys';
import { optionsOf } from '~/utils/studyOption';

/** The keys of a review. Each one is changed by pressing the new one. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{
  save: [patch: StudySettingsPatch];
  /** Whether the next key they press is for one of these, whatever it does elsewhere. */
  asking: [isAsking: boolean];
}>();

const { t } = useI18n();
const keys = optionsOf(props, emit)('keys');
/** This one is the device's, and not the account's. */
const { keys: isSaid } = useStudyView();
const rows = computed(() =>
  keyRows(keys.value, props.settings.options.buttons === 4).map(({ action, text, key }) => ({
    action,
    text: t(text),
    label: key ? keyLabel(key, t('study.keys.space')) : t('study.keys.none'),
  })),
);

/** What waits for its new key. */
const asking = ref<StudyKey | null>(null);
watch(
  () => asking.value !== null,
  (isAsking) => emit('asking', isAsking),
);
onBeforeUnmount(() => emit('asking', false));
/** Let go of, some browsers would still press the button with it. */
let taken = false;

function onKeydown(event: KeyboardEvent, action: StudyKey) {
  if (asking.value !== action || event.key === 'Tab') return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  if (event.key !== 'Escape') {
    const key = event.key === 'Backspace' || event.key === 'Delete' ? '' : keyName(event);
    if (key === null) return;
    keys.value = withKey(keys.value, action, key);
  }
  asking.value = null;
  taken = true;
}
function onKeyup(event: KeyboardEvent) {
  if (taken) event.preventDefault();
  taken = false;
}
</script>

<template>
  <StudySettingsList>
    <StudyLine v-for="{ action, text, label } in rows" :key="action" :name="text" :about="asking === action ? t('study.settings.keysNone') : undefined">
      <button
        type="button"
        class="key"
        :class="{ 'is-asking': asking === action }"
        :aria-label="asking === action ? t('study.settings.keysPress') : `${text}: ${label}`"
        :data-testid="`study-key-${action}`"
        @click="asking = action"
        @blur="asking = null"
        @keydown="onKeydown($event, action)"
        @keyup="onKeyup"
      >{{ asking === action ? t('study.settings.keysPress') : label }}</button>
    </StudyLine>
    <StudyLine :name="t('study.settings.keyHints')" :about="t('study.settings.onlyHere')">
      <StudySwitch v-model="isSaid" :label="t('study.settings.keyHints')" data-testid="study-set-key-hints" />
    </StudyLine>
  </StudySettingsList>
</template>

<style scoped>
.key {
  min-width: 44px;
  height: 32px;
  flex-shrink: 0;
  padding-inline: 12px;
  border: 1px solid var(--line);
  border-bottom-width: 3px;
  border-radius: 7px;
  background: var(--surface-hover);
  font-size: 13px;
  font-weight: 600;
  text-align: center;
}

.key:hover {
  border-color: var(--line-hover);
}

.key.is-asking {
  border-color: var(--input-focus-ring);
  font-weight: 400;
  color: var(--ink-muted);
}
</style>
