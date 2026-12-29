<script setup lang="ts">
import { mdiCheck, mdiInformationOutline } from '@mdi/js';
import { ANKI_CARD_NEEDS, MAX_DECK_FILE_BYTES, MAX_DECK_FILES_BYTES } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { roundBytes } from '~/utils/formatBytes';
import type { Deck } from '~/utils/studyDecks';

/** What a deck has to do with the reader's Anki: it goes on in step with the one there until they want it only here, which
 * is told before it is done. */
const props = defineProps<{ deck: Deck }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const { formatNumber } = useFormat();
const anki = useAnkiDeck();
const { keep } = useKeepDeck(() => [props.deck], anki.load);
const view = computed(() => props.deck.view);
const { now, isAlone, hold } = useAnkiDeckNews(() => view.value);
const shares = useKeptShares();

/** What there is to say of it now, if anything. */
const about = computed(() => {
  const { waiting = 0 } = view.value ?? {};
  if (now.value) return now.value.title;
  if (waiting === 0) return undefined;
  return hold.value?.title ?? t('ankiDeck.waiting', { count: formatNumber(waiting) }, waiting);
});
/** What did not get there, and what is not the same here. */
const lines = computed(() => {
  const { problems, refused = 0 } = view.value ?? {};
  const { cards = {}, files = 0 } = problems ?? {};
  const room = { file: roundBytes(MAX_DECK_FILE_BYTES, locale.value), all: roundBytes(MAX_DECK_FILES_BYTES, locale.value) };
  const found: Array<[name: string, count: number]> = [
    ['refused', refused],
    ...ANKI_CARD_NEEDS.map((need): [string, number] => [`only.${need}`, cards[need] ?? 0]),
    ['only.files', files],
  ];
  return found
    .filter(([, count]) => count > 0)
    .map(([name, count]) => t(`ankiDeck.${name}`, { count: formatNumber(count), ...room }, count));
});

const isAsking = ref(false);
/** They have said yes, and the deck does not say it yet. */
const isSent = ref(false);
const isGoing = computed(() => isSent.value || Boolean(view.value?.leaving));
const share = computed(() => shares.value[view.value?.leaving ?? ''] ?? 0);
async function go() {
  if (!view.value) return;
  isSent.value = true;
  const isDone = await keep(view.value, props.deck.name);
  isSent.value = false;
  if (isDone) isAsking.value = false;
}

/** Why it cannot be only here, or not yet. */
const why = computed(() => {
  const { cards = 0, onlyThere = 0, whole = false } = view.value ?? {};
  if (!whole) return t('ankiDeck.keep.notYet');
  return onlyThere === cards ? t('ankiDeck.keep.none') : '';
});
// They open their Anki for it, and it takes some minutes.
anki.lookWhile(() => isAsking.value && !view.value?.whole);

/** What stays as it is, and what does not. */
const told = computed(() => {
  const { cards = 0, onlyThere = 0 } = view.value ?? {};
  const here = cards - onlyThere;
  return {
    stays: [
      onlyThere > 0 ? t('ankiDeck.keep.some', { count: formatNumber(here) }, here) : t('ankiDeck.keep.cards'),
      t('ankiDeck.keep.goOn'),
      t('ankiDeck.keep.own'),
      t('ankiDeck.keep.there'),
    ],
    changes: [
      t('ankiDeck.keep.look'),
      ...(onlyThere > 0 ? [t('ankiDeck.keep.rest', { count: formatNumber(onlyThere) }, onlyThere)] : []),
    ],
  };
});
</script>

<template>
  <StudyGroup title="Anki">
    <StudyLine :name="t('ankiDeck.keep.step')" :about="about">
      <StudySwitch :model-value="!isGoing" :label="t('ankiDeck.keep.step')" :disabled="isGoing || !view || view.cards === 0" data-testid="study-deck-step" @update:model-value="isAsking = true" />
      <template v-if="lines.length > 0" #under>
        <ul class="in-step__lines" data-testid="study-deck-step-lines">
          <li v-for="line in lines" :key="line">{{ line }}</li>
        </ul>
      </template>
    </StudyLine>
  </StudyGroup>

  <StudyWindow :open="isAsking" :title="t('ankiDeck.keep.title', { name: deck.name })" size="small" z-index-class="z-70" data-testid="study-deck-keep-window" @close="isAsking = false">
    <p v-if="why" class="in-step__why" data-testid="study-deck-keep-why">{{ why }}</p>
    <ul v-else class="in-step__told">
      <li v-for="line in told.stays" :key="line"><UiBaseIcon :path="mdiCheck" w="w-[18px]" h="h-[18px]" :size="18" class="in-step__check" />{{ line }}</li>
      <li v-for="line in told.changes" :key="line"><UiBaseIcon :path="mdiInformationOutline" w="w-[18px]" h="h-[18px]" :size="18" />{{ line }}</li>
    </ul>
    <template #foot>
      <progress v-if="isGoing" class="nd-progress in-step__share" :value="share" max="1" :aria-label="t('ankiDeck.keep.step')" data-testid="study-deck-keep-share" />
      <template v-else-if="why">
        <button type="button" class="nd-btn nd-study-btn" @click="isAsking = false">{{ t('study.close') }}</button>
        <NuxtLink v-if="isAlone" :to="localePath('/study/settings#anki')" class="nd-btn-accent">{{ t('ankiDeck.alone.connect') }}</NuxtLink>
      </template>
      <template v-else>
        <button type="button" class="nd-btn nd-study-btn" data-testid="study-deck-keep-cancel" @click="isAsking = false">{{ t('study.edit.cancel') }}</button>
        <button type="button" class="nd-btn-accent" data-testid="study-deck-keep-go" @click="go">{{ t('ankiDeck.keep.go') }}</button>
      </template>
    </template>
  </StudyWindow>
</template>

<style scoped>
.in-step__lines {
  display: grid;
  gap: 6px;
  padding-block: 6px 4px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.in-step__told,
.in-step__why {
  font-size: 15px;
  line-height: 22px;
}

.in-step__told {
  display: grid;
  gap: 12px;
}

.in-step__told li {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.in-step__told li > :first-child {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--ink-faint);
}

.in-step__told li > .in-step__check {
  color: var(--study-due);
}

.in-step__share {
  flex: 1;
}
</style>
