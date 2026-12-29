<script setup lang="ts">
import type { AnkiLink } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core';
import { formatBytes } from '~/utils/formatBytes';
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import type { Deck } from '~/utils/studyDecks';
import { optionsOf } from '~/utils/studyOption';

/** The reader's Anki: the computers it is on, its decks that are studied here too, and what goes from one to the other. */
const props = defineProps<{ settings: StudySettings; decks: readonly Deck[] }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch]; deck: [id: number] }>();

const { t, locale } = useI18n();
const { formatNumber, formatRelativeTime } = useFormat();
const showsOwn = optionsOf(props, emit)('own');

const addon = useAnkiAddon();
const { known, links, isLinked, waiting, options, place } = addon;
const isFailed = ref(false);
async function look() {
  isFailed.value = !(await addon.load());
}
// They connect it in Anki and in another tab, and come back to this one.
const visibility = useDocumentVisibility();
watch(visibility, (now) => {
  if (now === 'visible') void look();
});
const lastSeen = ({ seenAt }: AnkiLink) =>
  seenAt ? t('ankiAddon.synced', { when: formatRelativeTime(seenAt, { inSentence: true }) }) : t('ankiAddon.never');
const theirs = computed(() => props.decks.filter(({ anki }) => anki !== null));

/** Their words of here in Anki: what it does, or how it goes. */
const words = useAnkiOwn();
const isInAnki = computed(() => words.state.value?.on ?? false);
const wordsAbout = computed(() => {
  const { there = 0, waiting: toGo = 0, lacking = 0 } = words.state.value ?? {};
  if (words.isTooOld.value) return t('ankiDeck.own.old');
  if (!isInAnki.value) return t('ankiDeck.own.about');
  const all = there + toGo + lacking;
  if (lacking > 0) return t('ankiDeck.own.making', { count: formatNumber(there + toGo), total: formatNumber(all) });
  const name = toGo > 0 ? 'waiting' : 'there';
  return t(`ankiDeck.own.${name}`, { count: formatNumber(toGo || there) }, toGo || there);
});
useIntervalFn(() => {
  if (isInAnki.value && words.state.value?.waiting && visibility.value === 'visible') void words.keepUp();
}, 5_000);

/** What their cards brought from Anki, and how much room it takes. */
const { here, sending, load: loadFiles, remove: removeFiles } = useStudyFiles();
const room = computed(() => {
  const { files = 0, bytes = 0, limit = 0 } = here.value ?? {};
  const [size, most] = [formatBytes(bytes, locale.value), formatBytes(limit, locale.value)];
  return t('study.settings.ownRoom', { count: formatNumber(files), size, limit: most }, files);
});
const isAsking = ref(false);
const isDeleting = ref(false);
async function deleteFiles() {
  isAsking.value = false;
  isDeleting.value = true;
  await removeFiles();
  isDeleting.value = false;
}

const leaving = shallowRef<AnkiLink | null>(null);
/** Two computers may have the same system: when each synced tells them apart. */
const leavingAbout = computed(() => {
  if (!leaving.value) return '';
  const name = `${t('ankiAddon.linked', { system: leaving.value.about.system })} · ${lastSeen(leaving.value)}.`;
  return [
    ...(links.value.length > 1 ? [name] : []),
    t('ankiAddon.disconnectAbout'),
    ...(links.value.length === 1 && waiting.value.length > 0 ? [t('ankiAddon.lastWaiting')] : []),
  ].join(' ');
});
async function disconnect() {
  const link = leaving.value;
  leaving.value = null;
  if (link) await addon.disconnect(link.id);
}

onMounted(() => {
  void look();
  void loadFiles();
  void words.keepUp();
});
</script>

<template>
  <span v-if="!known && !isFailed" class="nd-spinner anki__wait" role="status" :aria-label="t('study.loading')" />
  <p v-else-if="!known" class="anki__steps" role="alert">
    {{ t('study.settings.ankiFailed') }}
    <button type="button" class="nd-btn nd-study-btn" @click="look">{{ t('study.review.retry') }}</button>
  </p>
  <template v-else-if="isLinked">
    <StudySettingsList>
      <div v-for="link in links" :key="link.id" class="study-line anki__link" data-testid="study-anki-link">
        <i />
        <p>{{ t('ankiAddon.linked', { system: link.about.system }) }}<small>{{ lastSeen(link) }}</small></p>
        <button type="button" class="nd-btn nd-study-btn" data-testid="study-anki-disconnect" @click="leaving = link">{{ t('ankiAddon.disconnect') }}</button>
      </div>
    </StudySettingsList>
    <StudySettingsList v-if="theirs.length > 0" :title="t('study.settings.ankiStep')">
      <StudySettingsDoor v-for="deck in theirs" :key="deck.id" :name="deck.name" data-testid="study-anki-deck" @click="emit('deck', deck.id)" />
    </StudySettingsList>
  </template>
  <div v-else-if="place" class="anki__steps" data-testid="study-anki-connect">
    <StudyAnkiSteps />
    <p>{{ t('ankiAddon.keepConnect') }}</p>
  </div>

  <StudySettingsList v-if="known && (isLinked || (here && here.files > 0))" class="anki__rest">
    <template v-if="isLinked">
      <StudyLine :name="t('ankiAddon.words')" :about="t('ankiAddon.wordsAbout')">
        <StudySwitch :model-value="options.words" :label="t('ankiAddon.words')" data-testid="study-set-anki-words" @update:model-value="addon.setOption('words', $event)" />
      </StudyLine>
      <StudyLine :name="t('ankiAddon.reviews')" :about="t('ankiAddon.reviewsAbout')">
        <StudySwitch :model-value="options.reviews" :label="t('ankiAddon.reviews')" data-testid="study-set-anki-reviews" @update:model-value="addon.setOption('reviews', $event)" />
      </StudyLine>
    </template>
    <template v-if="here && here.files > 0">
      <StudyLine :name="t('study.settings.own')" :about="room">
        <StudySwitch v-model="showsOwn" :label="t('study.settings.own')" data-testid="study-set-own" />
      </StudyLine>
      <StudyLine :name="t('study.settings.ownDelete')" :about="t('study.settings.ownDeleteAbout')">
        <button type="button" class="nd-btn nd-study-btn" :disabled="isDeleting || sending !== null" data-testid="study-own-delete" @click="isAsking = true">{{ t('study.settings.ownDeleteGo') }}</button>
      </StudyLine>
    </template>
    <StudyLine v-if="isLinked && words.state.value" :name="t('ankiDeck.own.title')" :about="wordsAbout">
      <StudySwitch
        :model-value="isInAnki"
        :label="t('ankiDeck.own.title')"
        :disabled="words.busy.value || (words.isTooOld.value && !isInAnki)"
        data-testid="study-set-anki-own"
        @update:model-value="words.turn($event)"
      />
    </StudyLine>
  </StudySettingsList>

  <CommonConfirmModal
    :visible="isAsking"
    :title="t('study.settings.ownDeleteTitle')"
    :description="t('study.settings.ownDeleteText')"
    :confirm-label="t('study.settings.ownDeleteGo')"
    z-index-class="z-70"
    @confirm="deleteFiles"
    @cancel="isAsking = false"
  />
  <CommonConfirmModal
    :visible="leaving !== null"
    :title="t('ankiAddon.disconnectTitle')"
    :description="leavingAbout"
    :confirm-label="t('ankiAddon.disconnect')"
    z-index-class="z-70"
    @confirm="disconnect"
    @cancel="leaving = null"
  />
</template>

<style scoped>
.anki__wait {
  display: block;
  margin: 40px auto;
}

.anki__link {
  display: flex;
  min-height: 72px;
  align-items: center;
  gap: 14px;
}

.anki__link > i {
  width: 10px;
  height: 10px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--study-due);
}

.anki__link > p {
  min-width: 0;
  flex: 1;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.45;
}

.anki__link small {
  display: block;
  font-size: 13px;
  font-weight: 400;
  color: var(--ink-muted);
}

.anki__steps {
  display: grid;
  gap: 16px;
  font-size: 14px;
  line-height: 1.5;
}

.anki__steps > p {
  font-size: 13px;
  color: var(--ink-muted);
}

.anki__steps > .nd-btn {
  justify-self: start;
}

/* Under the list of computers, or the steps. */
.anki__rest:not(:first-child) {
  margin-top: 28px;
}
</style>
