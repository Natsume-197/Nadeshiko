<script setup lang="ts">
import { mdiArrowDown, mdiArrowUp } from '@mdi/js';
import type { UserDictionaryListResponse } from '@brigadasos/nadeshiko-sdk';
import { inCardOrder } from '~/utils/cardDictionaries';
import type { StudyOptions } from '~/utils/study';

/** The dictionaries of the answer: as the search has them, or in an order of the cards' own. */
const props = defineProps<{
  /** It is part of a page to stay in, and says nothing of the one that brings more of them. */
  stays?: boolean;
}>();
const model = defineModel<StudyOptions['dictionaries']>({ required: true });

const { t } = useI18n();
const localePath = useLocalePath();
const sdk = useNadeshikoSdk();

const stack = ref<UserDictionaryListResponse | null>(null);
onMounted(async () => {
  // Without the list there is nothing to order; the cards go on as they are.
  stack.value = await sdk.listUserDictionaries().catch(() => null);
});

/** Those that say what a word means, in the order of the search. */
const inSearch = computed(() => {
  if (!stack.value) return [];
  const { builtin, dictionaries } = stack.value;
  const all = dictionaries.map((one) => ({ id: one.stackId, name: one.title, searched: one.enabled, means: one.hasTerms }));
  all.splice(Math.max(0, Math.min(builtin.position, all.length)), 0, {
    id: builtin.id,
    name: t('accountSettings.dictionaries.builtinTitle'),
    searched: builtin.enabled,
    means: true,
  });
  return all.filter(({ means }) => means);
});
const rows = computed(() => inCardOrder(inSearch.value, model.value));
const save = (list: ReadonlyArray<{ id: string; on: boolean }>) => {
  model.value = list.map(({ id, on }) => ({ id, on }));
};

const same = computed({
  get: () => model.value === null || model.value === undefined,
  set: (isSame: boolean) => {
    if (isSame) model.value = null;
    else save(rows.value);
  },
});
const isEmpty = computed(() => props.stays && inSearch.value.length <= 1);
const usable = computed(() => rows.value.filter((row) => row.on && row.searched).length);

function move(from: number, by: number) {
  const list = [...rows.value];
  list.splice(from + by, 0, ...list.splice(from, 1));
  save(list);
}
const turn = (id: string, on: boolean) => save(rows.value.map((row) => (row.id === id ? { ...row, on } : row)));
</script>

<template>
  <StudySettingsList v-if="stack && !isEmpty" :title="t('accountSettings.tabs.dictionaries')" data-testid="study-set-dictionaries">
    <StudySettingsRow v-if="inSearch.length > 1" :name="t('study.settings.dictionariesSame')" :about="t('study.settings.dictionariesSameAbout')">
      <StudySwitch v-model="same" :label="t('study.settings.dictionariesSame')" data-testid="study-set-dictionaries-same" />
    </StudySettingsRow>
    <template v-if="!same">
      <StudySettingsRow v-for="(row, i) in rows" :key="row.id" :name="row.name" :about="row.searched ? undefined : t('study.settings.dictionariesOff')" data-testid="study-set-dictionary">
        <span class="dictionary">
          <button type="button" class="nd-study-icon" :disabled="i === 0" :aria-label="`${t('study.source.up')}: ${row.name}`" @click="move(i, -1)"><UiBaseIcon :path="mdiArrowUp" w="w-5" h="h-5" :size="19" /></button>
          <button type="button" class="nd-study-icon" :disabled="i === rows.length - 1" :aria-label="`${t('study.source.down')}: ${row.name}`" @click="move(i, 1)"><UiBaseIcon :path="mdiArrowDown" w="w-5" h="h-5" :size="19" /></button>
          <!-- The last one stays: an answer needs a meaning. -->
          <StudySwitch :model-value="row.on && row.searched" :label="row.name" :disabled="!row.searched || (row.on && usable === 1)" @update:model-value="(on: boolean) => turn(row.id, on)" />
        </span>
      </StudySettingsRow>
    </template>
    <StudySettingsRow v-if="!stays" :name="t('wordEntry.settings.manageDictionaries')" :about="inSearch.length > 1 ? undefined : t('study.settings.dictionariesNone')">
      <NuxtLink :to="localePath('/user/dictionaries')" class="nd-study-btn" data-testid="study-manage-dictionaries">{{ t('accountSettings.tabs.dictionaries') }}</NuxtLink>
    </StudySettingsRow>
  </StudySettingsList>
</template>

<style scoped>
a.nd-study-btn {
  display: inline-flex;
  align-items: center;
}

.dictionary {
  display: flex;
  align-items: center;
  gap: 4px;
}

.dictionary :deep([role='switch']) {
  margin-inline-start: 8px;
}

.dictionary .nd-study-icon:disabled {
  opacity: 0.3;
}
</style>
