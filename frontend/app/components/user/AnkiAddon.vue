<script setup lang="ts">
import { mdiChevronDown, mdiClose } from '@mdi/js';
import type { AnkiLink } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { useDocumentVisibility } from '@vueuse/core';
import SettingsSection from './SettingsSection.vue';

/** The reader's Anki through our add-on: how to connect it, what it brings and takes, and the notes on their way. */
const { t } = useI18n();
const { formatNumber, formatRelativeTime } = useFormat();
const localePath = useLocalePath();
const addon = useAnkiAddon();
const { place, known, links, isLinked, waiting, refused, onHold, options } = addon;
/** Without a place for the files of the cards, no deck can be reviewed here. */
const { cardOrigin } = useRuntimeConfig().public;

const id = useId();
const isOpen = ref(false);
// What they came to see: a note that did not arrive.
watch(
  () => refused.value.length > 0,
  (some) => {
    if (some) isOpen.value = true;
  },
  { immediate: true },
);

onMounted(addon.load);
// They connect it in Anki and in another tab, and come back to this one.
watch(useDocumentVisibility(), (now) => {
  if (now === 'visible') void addon.load();
});

const lastSeen = (link: AnkiLink) =>
  link.seenAt ? t('ankiAddon.synced', { when: formatRelativeTime(link.seenAt, { inSentence: true }) }) : t('ankiAddon.never');
const count = (name: string, notes: readonly unknown[]) =>
  notes.length > 0 ? [t(`ankiAddon.${name}`, { count: formatNumber(notes.length) }, notes.length)] : [];
const about = (link: AnkiLink) =>
  [lastSeen(link), ...count('waitingCount', waiting.value), ...count('refusedCount', refused.value)].join(' · ');
const nameOf = (word: string | null) => word ?? t('accountSettings.anki.sentenceGroup');

const lists = computed(() =>
  [
    { name: 'waiting', notes: waiting.value },
    { name: 'refused', notes: refused.value },
  ].filter(({ notes }) => notes.length > 0),
);

const leaving = ref<AnkiLink | null>(null);
const isLast = computed(() => links.value.length === 1);
const leavingAbout = computed(() =>
  [t('ankiAddon.disconnectAbout'), ...(isLast.value && waiting.value.length > 0 ? [t('ankiAddon.lastWaiting')] : [])].join(' '),
);
async function disconnect() {
  const link = leaving.value;
  leaving.value = null;
  if (link) await addon.disconnect(link.id);
}
</script>

<template>
  <SettingsSection v-if="known && (isLinked || place)" :title="t('ankiAddon.title')" class="anki-addon" data-testid="anki-addon">
    <div class="nd-settings-item nd-settings-row">
      <div class="min-w-0">
        <template v-if="isLinked">
          <div v-for="(link, index) in links" :key="link.id" :class="{ 'mt-2': index > 0 }" :title="t('ankiAddon.versions', { ...link.about })">
            <p class="nd-settings-row-title">{{ t('ankiAddon.linked', { system: link.about.system }) }}</p>
            <p class="nd-settings-row-desc" data-testid="anki-addon-about">{{ index === 0 ? about(link) : lastSeen(link) }}</p>
          </div>
        </template>
        <p v-else class="nd-settings-row-desc !mt-0">{{ t('ankiAddon.about') }}</p>
        <NuxtLink v-if="cardOrigin" :to="localePath('/study#anki')" class="anki-addon__link" data-testid="anki-addon-deck">{{ t('ankiDeck.title') }}</NuxtLink>
      </div>
      <button type="button" class="nd-btn shrink-0" :aria-expanded="isOpen" :aria-controls="id" data-testid="anki-addon-toggle" @click="isOpen = !isOpen">
        {{ isLinked ? t('searchContainer.hiddenResultsManage') : t('ankiAddon.how') }}
        <UiBaseIcon :path="mdiChevronDown" size="16" :class="{ 'rotate-180': isOpen }" />
      </button>
    </div>

    <div v-if="isOpen" :id="id" class="anki-addon__rest">
      <template v-if="isLinked">
        <div v-for="name in ['words', 'reviews'] as const" :key="name" class="nd-settings-item flex items-center justify-between gap-6">
          <div class="min-w-0">
            <label :for="`${id}-${name}`" class="nd-settings-row-title cursor-pointer">{{ t(`ankiAddon.${name}`) }}</label>
            <p :id="`${id}-${name}-about`" class="nd-settings-row-desc">{{ t(`ankiAddon.${name}About`) }}</p>
            <!-- The decks its words come from are chosen in My vocabulary, under Sources. -->
            <NuxtLink v-if="name === 'words'" :to="localePath('/tools/vocabulary?tab=sources')" class="anki-addon__link" data-testid="anki-addon-words-decks">{{ t('ankiAddon.wordsDecks') }}</NuxtLink>
          </div>
          <input
            :id="`${id}-${name}`"
            type="checkbox"
            class="nd-settings-switch shrink-0"
            :checked="options[name]"
            :aria-describedby="`${id}-${name}-about`"
            :data-testid="`anki-addon-${name}`"
            @change="addon.setOption(name, ($event.target as HTMLInputElement).checked)"
          />
        </div>

        <div v-for="{ name, notes } in lists" :key="name" class="nd-settings-item" :data-testid="`anki-addon-${name}`">
          <h3 class="nd-settings-row-title">{{ t(`ankiAddon.${name}Title`) }}</h3>
          <p v-if="name === 'waiting'" class="nd-settings-row-desc">{{ t(onHold ? 'ankiAddon.hold.about' : 'ankiAddon.waitingAbout') }}</p>
          <ul class="anki-addon__notes">
            <li v-for="note in notes" :key="note.id">
              <div class="min-w-0">
                <span class="anki-addon__word" lang="ja">{{ nameOf(note.word) }}</span>
                <span class="nd-settings-row-desc">{{ note.error ? t(`ankiAddon.errors.${note.error}`) : formatRelativeTime(note.at) }}</span>
              </div>
              <button
                type="button"
                class="nd-btn-ghost nd-btn-icon shrink-0"
                :aria-label="t('ankiAddon.remove', { word: nameOf(note.word) })"
                :title="t('ankiAddon.remove', { word: nameOf(note.word) })"
                @click="addon.removeNote(note.id)"
              >
                <UiBaseIcon :path="mdiClose" size="18" />
              </button>
            </li>
          </ul>
        </div>

        <div class="nd-settings-item flex flex-wrap gap-2">
          <button v-for="link in links" :key="link.id" type="button" class="nd-btn" data-testid="anki-addon-disconnect" @click="leaving = link">
            {{ t('ankiAddon.disconnect') }}<template v-if="links.length > 1"> · {{ t('ankiAddon.linked', { system: link.about.system }) }}</template>
          </button>
        </div>
      </template>

      <div v-else class="nd-settings-item">
        <StudyAnkiSteps />
        <p class="nd-settings-row-desc !mt-4">{{ t('ankiAddon.keepConnect') }}</p>
      </div>
    </div>

    <CommonConfirmModal
      :visible="leaving !== null"
      :title="t('ankiAddon.disconnectTitle')"
      :description="leavingAbout"
      :confirm-label="t('ankiAddon.disconnect')"
      @confirm="disconnect"
      @cancel="leaving = null"
    >
      <!-- Two computers may have the same system: when each synced tells them apart. -->
      <span v-if="leaving && !isLast" class="mb-2 block text-ink">
        {{ t('ankiAddon.linked', { system: leaving.about.system }) }} · {{ lastSeen(leaving) }}
      </span>
      {{ leavingAbout }}
    </CommonConfirmModal>
  </SettingsSection>
</template>

<style scoped>
.anki-addon__rest > * {
  border-top: 1px solid var(--line-subtle);
}

.anki-addon__link {
  display: inline-block;
  padding-block: 4px;
  font-size: 13px;
  text-decoration: underline;
  text-underline-offset: 3px;
}

.anki-addon__notes {
  max-height: 320px;
  margin-top: 8px;
  overflow-y: auto;
}

.anki-addon__notes li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-block: 6px;
}

.anki-addon__notes li + li {
  border-top: 1px solid var(--line-subtle);
}

.anki-addon__word {
  margin-inline-end: 10px;
  overflow-wrap: anywhere;
}
</style>
