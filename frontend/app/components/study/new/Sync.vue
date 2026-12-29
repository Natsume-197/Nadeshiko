<script setup lang="ts">
import { mdiCheck, mdiContentCopy, mdiDownload } from '@mdi/js';
import { isSameTree, MAX_ANKI_DECKS } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { deckName } from '~/utils/ankiDeck';
import { copyToClipboard } from '~/utils/media';

/** The decks of the reader's Anki that they can review here too, or how to connect it. */
const { t } = useI18n();
const anki = useAnkiDeck();
const { addon, step, room, offers, askAgain } = useAnkiOffers(anki);

/** The names of the ones that they want. */
const chosen = ref<string[]>([]);
watch(offers, (now) => {
  // With only one there is nothing to choose.
  if (now.length === 1 && now[0]) chosen.value = [now[0].name];
}, { immediate: true });
/** One that has another inside brings its cards too. */
function toggle(name: string) {
  chosen.value = chosen.value.includes(name)
    ? chosen.value.filter((one) => one !== name)
    : [...chosen.value.filter((one) => !isSameTree(one, name)), name];
}

defineExpose({
  step,
  chosen,
  busy: anki.busy,
  /** Asks their Anki for them, one after another. Answers with the names that they go by here. */
  async bring(): Promise<string[]> {
    const names = [...chosen.value];
    for (const name of names) await anki.choose(name);
    return names.map(deckName);
  },
});

/** The number of the add-on in AnkiWeb, or else the address of its file. */
const { place } = addon;
const isCode = /^\d+$/.test(place);
const copied = ref(false);
async function copy() {
  await copyToClipboard(place);
  copied.value = true;
}
</script>

<template>
  <div aria-live="polite" class="sync" data-testid="study-new-sync">
    <template v-if="step === 'choose'">
      <StudyNewPick
        v-for="{ name, about } in offers"
        :key="name"
        :name="deckName(name)"
        :about="about"
        :chosen="chosen.includes(name)"
        :disabled="!chosen.includes(name) && chosen.length >= room"
        :data-testid="`study-anki-${name}`"
        @click="toggle(name)"
      />
      <p v-if="anki.known.value?.needsFsrs" class="sync__note">{{ t('ankiDeck.turnsOnFsrs') }}</p>
    </template>
    <ol v-else-if="step === 'connect'" class="sync__steps">
      <li>
        <b>{{ t('study.new.connect.add') }}</b>
        <small>{{ t(isCode ? 'study.new.connect.addCode' : 'study.new.connect.addFile') }}</small>
        <button v-if="isCode" type="button" class="sync__code" data-testid="study-anki-code" @click="copy">
          <code>{{ place }}</code><UiBaseIcon :path="copied ? mdiCheck : mdiContentCopy" w="w-4" h="h-4" :size="16" />{{ t(copied ? 'study.new.connect.copied' : 'study.new.connect.copy') }}
        </button>
        <a v-else :href="place" class="sync__code" download><UiBaseIcon :path="mdiDownload" w="w-4" h="h-4" :size="16" />{{ t('ankiAddon.steps.download') }}</a>
      </li>
      <li><b>{{ t('study.new.connect.press') }}</b><small>{{ t('study.new.connect.pressAbout') }}</small></li>
      <li><b>{{ t('study.new.connect.confirm') }}</b><small>{{ t('ankiAddon.steps.confirm') }}</small></li>
    </ol>
    <p v-else-if="step === 'reading'" class="sync__says"><b>{{ t('ankiDeck.start.reading') }}</b>{{ t('ankiDeck.start.readingAbout') }}</p>
    <p v-else-if="step === 'full'" class="sync__says">{{ t('ankiDeck.full', { count: MAX_ANKI_DECKS }) }}</p>
    <p v-else-if="step === 'none'" class="sync__says">{{ t('ankiDeck.allHere') }}</p>
    <div v-else-if="step === 'failed'" class="sync__says">
      <p>{{ t('study.review.loadFailed') }}</p>
      <button type="button" class="nd-btn" @click="askAgain">{{ t('study.review.retry') }}</button>
    </div>
    <span v-else class="nd-spinner sync__wait" role="status" :aria-label="t('study.loading')" />
  </div>
</template>

<style scoped>
.sync,
.sync__steps {
  display: grid;
  gap: 12px;
}

.sync__steps {
  counter-reset: step;
}

.sync__steps li {
  position: relative;
  min-height: 80px;
  padding: 16px 20px;
  padding-inline-start: 68px;
  border: 1px solid var(--line);
  border-radius: 8px;
  counter-increment: step;
}

.sync__steps li::before {
  position: absolute;
  inset-inline-start: 20px;
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: 50%;
  background: var(--study-new);
  font-size: 14px;
  font-weight: 700;
  color: var(--background);
  content: counter(step);
}

.sync__steps b {
  display: block;
  font-size: 16px;
  font-weight: 600;
  line-height: 26px;
}

.sync__steps small,
.sync__note {
  display: block;
  font-size: 14px;
  line-height: 20px;
  color: var(--ink-muted);
}

.sync__code {
  display: inline-flex;
  height: 38px;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding-inline: 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  font-size: 14px;
  color: var(--ink-muted);
}

.sync__code:hover {
  border-color: var(--line-hover);
  color: var(--ink);
}

.sync__code code {
  margin-inline-end: 8px;
  font-size: 16px;
  color: var(--ink);
}

.sync__says {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding-block: 24px;
  text-align: center;
  color: var(--ink-muted);
}

.sync__says b {
  font-weight: 600;
  color: var(--ink);
}

.sync__wait {
  margin: 48px auto;
}

@media (max-width: 640px) {
  .sync,
  .sync__steps {
    gap: 10px;
  }

  .sync__steps li {
    padding: 14px 16px;
    padding-inline-start: 58px;
    border: 0;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .sync__steps li::before {
    inset-inline-start: 16px;
  }
}
</style>
