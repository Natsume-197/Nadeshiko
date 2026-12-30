<script setup lang="ts">
import {
  mdiCalendarArrowRight,
  mdiCardsOutline,
  mdiCheckAll,
  mdiCloudOffOutline,
  mdiCogOutline,
  mdiEarHearing,
  mdiEraser,
  mdiFlagCheckered,
  mdiImageRefreshOutline,
  mdiKeyboardOutline,
  mdiMagnify,
  mdiMovieOpenOutline,
  mdiPauseCircleOutline,
  mdiPencilOutline,
  mdiTrashCanOutline,
  mdiVolumeHigh,
} from '@mdi/js';
import { RATING_FAILED, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { SearchResult } from '~/types/search';
import { useCardClock } from '~/composables/useCardClock';
import { useCardProfiles } from '~/composables/useCardProfiles';
import { useStudyView } from '~/composables/useStudyView';
import { usePlayerStore } from '~/stores/player';
import { deckSounds, type FramedCard, framedOf, isDeckCard } from '~/utils/ankiDeck';
import { handleApiError } from '~/utils/apiError';
import { dragOf } from '~/utils/cardDrag';
import { posthog } from '~/utils/posthogClient';
import { buildWordSearchPath } from '~/utils/routes';
import {
  type CardAction,
  isOfNoWord,
  sceneResult,
  sceneSound,
  soundsOf,
  type StudyCard,
  type StudyScene,
  type StudySettings,
  wordSound,
} from '~/utils/study';
import { TEXT_SCALE } from '~/utils/studyCardFace';
import { type CardPart, partName } from '~/utils/studyCardParts';
import { readId } from '~/utils/studyCards';
import { canStudyToday } from '~/utils/studyDecks';
import { keysInUse } from '~/utils/studyKeys';
import { glossLanguageFor } from '~/utils/wordCard';

definePageMeta({
  layout: 'review',
  robots: false,
  middleware: ['study-reader', 'locale-preference'],
});

/** The next cards that have their sounds here before they show, and their pictures: those of ours have more of both. */
const AHEAD = 8;
const WORDS_AHEAD = 3;

const { t, locale } = useI18n();
const { fullPath, query } = useRoute();
const { deck, ahead } = query;
const router = useRouter();
const localePath = useLocalePath();
const account = userStore();
const reader = Number(account.userId);
const player = usePlayerStore();

useSeoMeta({ title: () => t('study.title') });

const start = useStudy();
/** The only deck to study. Whether it has cards of their Anki is known when they come from the start page. */
const only = readId(deck) ?? undefined;
const deckHere = start.summary.value?.decks.find(({ id }) => id === only);
const rounds = useStudyRounds();
const session = useStudySession({
  reader,
  locale: () => glossLanguageFor(locale.value),
  ahead: Number(ahead) || undefined,
  deck: only,
  hasAnki: deckHere?.anki !== null,
  rounds: rounds.session,
});
/** Tomorrow's cards are no part of them. */
const round = computed(() => (ahead !== undefined ? null : rounds.view.value));
const { practiseByEar } = useStudyWords();
const { compact } = useStudyView();
const { status, current, card, ankiCard, settings, cardSettings, summary, ankiDeck, answers, progress, history, tooLate } = session;
const { lastAction, unsent, offline, busy, isWrappingUp, canWrapUp } = session;
const offlineStudy = useOfflineStudy();

/** The card on the table when Anki says how it looks: one of a deck of theirs there, or one of here that came from it. */
const framed = computed<FramedCard | null>((before) => {
  const now = current.value && framedOf(current.value);
  // Something else about it changed, and its frame would draw it again.
  return now && before?.key === now.key && before.schedule === now.schedule ? before : now;
});
/** The one on the table when what it shows can be changed: not one of those, nor one that this device keeps, which has
 * nobody to tell. */
const changeable = computed(() => (card.value?.kept || card.value?.drawn ? null : card.value));
/** It is of a word, which they may know already. */
const isWord = computed(() => card.value !== null && !card.value.kanji && !isOfNoWord(card.value));

const options = computed(() => settings.value?.options ?? null);
/** The same with what the deck of the card changes. */
const look = computed(() => cardSettings.value?.options ?? null);
const audio = useSceneAudio(() => look.value?.soundSpeed ?? 1);

/** The settings of the cards, in a window beside the one on the table. */
const wantsChange = ref(false);
const part = ref<CardPart | null>(null);
const folded = ref(false);
const isChanging = computed(() => wantsChange.value && status.value === 'card' && changeable.value !== null);
const isBeside = computed(() => isChanging.value && !folded.value);
/** The page of the front is open for a card that has one to change. */
const isAtFront = computed(
  () => isBeside.value && part.value === 'front' && !card.value?.kanji && !card.value?.byEar,
);
/** The answer is in sight. While they change what the front has, it is the front that shows, and the session waits. */
const revealed = computed(() => session.revealed.value && !isAtFront.value);
const asItShows = { ...session, revealed };

const profiles = useCardProfiles({
  settings: () => settings.value as StudySettings,
  decks: () => start.summary.value?.decks ?? null,
  deck: () => (typeof card.value?.deck === 'number' ? { id: card.value.deck, profile: session.profileIn(card.value.deck) } : null),
  save(patch) {
    start.settings.value = settings.value;
    return start.saveSettings(patch);
  },
  async assign(id, profile) {
    session.changeProfile(id, profile);
    if (await start.setDeckSettings(id, { profile })) return;
    const theirs = start.summary.value?.decks.find((one) => one.id === id);
    if (theirs) session.changeProfile(id, theirs.settings.profile ?? null);
  },
});
watch(start.settings, (now) => now && session.changeSettings(now), { flush: 'sync' });
/** A picture that is still to come with the answer, or that is covered, does not show there before. */
const cardInSight = computed(() => (session.revealed.value || look.value?.picture === 'front' ? card.value : null));
const form = useTemplateRef<{ cancel: () => boolean }>('form');
function openChange() {
  part.value = null;
  folded.value = false;
  wantsChange.value = true;
  // The names of the decks.
  if (!start.summary.value) void start.load();
}
function stepBack() {
  if (form.value?.cancel()) return;
  if (part.value && !folded.value) part.value = null;
  else wantsChange.value = false;
}
const { templateOf } = useCardTemplates();
/** The designs of the community come from another site, which the cards of this device do without, and none of them has
 * a front to listen to. A card that came with its own keeps it. */
const isDrawn = (one: StudyCard) => !one.kanji && !one.kept && !one.byEar && !one.drawn;
const chosen = computed(() => templateOf(look.value?.template));
const template = computed(() => (card.value && isDrawn(card.value) ? chosen.value : null));
/** Our own card on the table: the reader's choice, or because the template they chose did not come out. */
const ours = ref(false);
const nextCards = shallowRef<StudyCard[]>([]);
const nextToDraw = computed(() => nextCards.value.filter((next) => !next.kanji && !next.byEar).map(session.forElsewhere));
const keys = computed(() => keysInUse(options.value?.keys));
const nextFramed = shallowRef<FramedCard[]>([]);
/** The cards in the frames that draw them, one of the template and one of Anki. While it is another card that is on the
 * table, the last one or the first to come: the frame waits for the next one, ready. */
const templateCard = shallowRef<StudyCard | null>(null);
const drawnCard = computed(() => templateCard.value && session.forElsewhere(templateCard.value));
const framedCard = shallowRef<FramedCard | null>(null);
const context = shallowRef<SearchResult | null>(null);
const editing = ref(false);
const atNote = ref(false);
const picking = ref(false);
const saving = ref(false);
const helping = ref(false);
const message = ref('');
/** The last answer, for the next card to show it. */
const said = ref<{ id: number; rating: StudyRating } | null>(null);

const cardLabel = computed(() =>
  t('study.review.cardOf', { number: progress.value.done + 1, total: progress.value.total }),
);
const actionMessage = computed(() =>
  lastAction.value ? t(`study.review.did.${lastAction.value.action}`, { word: lastAction.value.word }) : '',
);

/** What sounds by itself with a side of the card on the table. */
function heardOn(side: 'front' | 'back'): string[] {
  if (framed.value) {
    return ankiCard.value?.rules.autoplay === false ? [] : deckSounds(framed.value, side === 'front' ? 'q' : 'a');
  }
  if (card.value?.kanji && side === 'front') return [];
  return card.value && look.value ? soundsOf(card.value, side, look.value) : [];
}
const frontSounds = computed(() => heardOn('front'));
/** All there is to hear of a card as Anki draws it. With the answer, the question's come first, as there. */
const framedSounds = computed(() =>
  framed.value ? [...deckSounds(framed.value, 'q'), ...(revealed.value ? deckSounds(framed.value, 'a') : [])] : [],
);

const playScene = (speed = 1) => audio.play(card.value && sceneSound(card.value), speed);
/** Before the answer, only what the front has to say. */
function replay(speed = 1) {
  if (framed.value) audio.play(framedSounds.value);
  else if (revealed.value || card.value?.kanji?.skill === 'writing') playScene(speed);
  else audio.play(frontSounds.value, speed);
}
function playWord() {
  const sound = card.value && !framed.value && wordSound(card.value);
  if (sound && (revealed.value || frontSounds.value.includes(sound))) audio.play(sound);
}
const isPlaying = computed(
  () =>
    audio.playing.value &&
    (!revealed.value || (card.value !== null && audio.sounding.value === sceneSound(card.value))),
);

function reveal() {
  if (revealed.value) return;
  if (isAtFront.value) part.value = null;
  if (session.revealed.value) return;
  session.reveal();
  message.value = '';
  if (!framed.value) return audio.goOnWith(heardOn('back'));
  // Anki stops the question to say the answer.
  audio.stop();
  audio.play(heardOn('back'));
}

function answer(given: StudyRating) {
  if (clock.justShown()) return;
  const rating = clock.late.value ? RATING_FAILED : given;
  audio.stop();
  if (options.value?.vibrate) navigator.vibrate?.(rating === RATING_FAILED ? [20, 60, 20] : 20);
  const before = answers.value;
  session.answer(rating);
  if (answers.value > before) said.value = { id: answers.value, rating };
}

watch(current, () => {
  const next = session.nextCards(AHEAD);
  nextCards.value = next.filter((one): one is StudyCard => !isDeckCard(one) && !one.drawn).slice(0, WORDS_AHEAD);
  nextFramed.value = next.flatMap((one) => framedOf(one) ?? []);
  const own = [...(card.value ? [card.value] : []), ...nextCards.value].filter(isDrawn);
  if (template.value || !templateCard.value) templateCard.value = own[0] ?? null;
  framedCard.value = framed.value ?? framedCard.value ?? nextFramed.value[0] ?? null;
  const { picture, frontSound, backSound } = look.value ?? {};
  audio.preload(nextCards.value, {
    pictures: chosen.value === null && picture !== 'never',
    words: frontSound === 'new' || frontSound === 'word' || backSound === 'word' || backSound === 'both',
    others: nextFramed.value.flatMap((one) => [...deckSounds(one, 'q'), ...deckSounds(one, 'a')]),
  });
  // Refused before the first tap on a phone: the button is there for that.
  if (!revealed.value) audio.play(frontSounds.value);
});
watch(
  () => current.value?.key,
  () => {
    message.value = '';
  },
);
// Another design is for the card on the table too, whatever came of the one before.
watch(chosen, () => {
  ours.value = false;
  if (card.value && isDrawn(card.value)) templateCard.value = card.value;
});

async function run(action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    handleApiError('study:review-action-failed', error);
  }
}

const undo = () => {
  // On its way out: the start page has it.
  if (isOver.value) return;
  audio.stop();
  said.value = null;
  return run(session.undo);
};
function leave() {
  audio.stop();
  session.leave();
}

/** A new word can go before its answer: they know it. */
const canKnowAlready = computed(
  () => !revealed.value && isWord.value && card.value?.schedule.state === 'new' && !card.value.kept,
);
const hasTools = computed(
  () => framed.value !== null || canKnowAlready.value || (revealed.value && card.value !== null && !card.value.kept),
);

/** Whether there are scenes of ours to choose from. With one of their own nobody knows until they are asked for. */
const hasScenes = (card: StudyCard | null) => Boolean(card?.scene || card?.own);

const changeScene = () =>
  run(async () => {
    if (!revealed.value || !hasScenes(changeable.value)) return;
    const changed = await session.changeScene();
    if (changed === null) return;
    posthog.capture('study_scene_changed', { found: changed });
    if (changed) playScene();
    else message.value = t('study.review.noOtherScene');
  });

const act = (action: CardAction) => {
  if (!isWord.value && (action === 'known' || action === 'ignore')) return;
  if (!card.value || card.value.kept) return;
  audio.stop();
  said.value = null;
  posthog.capture('study_card_action', { action });
  return run(() => session.act(action));
};

/** A second card for this word, by ear. */
const byEar = () =>
  run(async () => {
    if (card.value) message.value = await practiseByEar(card.value.key, card.value.word.headword);
  });

function openContext() {
  const scene = changeable.value?.scene;
  if (!revealed.value || !scene) return;
  audio.stop();
  context.value = sceneResult(scene);
}
function closeContext() {
  context.value = null;
  player.hidePlayer();
}

const openEdit = (note = false) => {
  if (!revealed.value || !changeable.value || changeable.value.kanji) return;
  atNote.value = note;
  editing.value = true;
};
/** Saves what a dialog changed on the card, and closes it. */
const save = (change: () => Promise<void>) =>
  run(async () => {
    saving.value = true;
    try {
      await change();
      session.dismissHelp();
      editing.value = false;
      picking.value = false;
    } finally {
      saving.value = false;
    }
  });
const saveEdit = (change: { meaning: string | null; note: string | null; pinned: boolean }) =>
  save(() => session.edit(change));

function openScenes() {
  audio.stop();
  picking.value = true;
}
const keepScene = (scene: StudyScene | 'own' | null) =>
  save(async () => {
    if (scene === null || scene === 'own') return session.edit({ pinned: false, own: scene === 'own' });
    await session.keepScene(scene);
    message.value = t('study.slipping.kept');
  });

/** In a new tab: the session stays where it was. */
function openWord(query: string) {
  window.open(localePath(buildWordSearchPath(query)), '_blank', 'noopener');
}

const exit = () => router.push(localePath('/study'));

useReviewKeys(
  {
    active: () => status.value === 'card',
    revealed: () => revealed.value,
    buttons: () => options.value?.buttons ?? 2,
    keys: () => options.value?.keys,
  },
  {
    reveal,
    answer,
    undo: () => void undo(),
    replay,
    word: playWord,
    scene: () => void changeScene(),
    context: openContext,
    edit: () => openEdit(),
    later: () => void act('later'),
    suspend: () => void act('suspend'),
    known: () => void act('known'),
    exit: () => void exit(),
    help: () => {
      helping.value = true;
    },
  },
);

const { isAnyModalOpen } = useModalState();
const { openDropdownId, isTokenTooltipOpen } = useDropdownState();
const isHelped = computed(() => revealed.value && card.value?.slipping === true);
const clock = useCardClock({
  card: () =>
    status.value === 'card' && current.value
      ? `${current.value.key}:${current.value.schedule.reps}:${answers.value}`
      : null,
  isNew: () => current.value?.schedule.state === 'new',
  revealed: () => session.revealed.value,
  options: () => options.value,
  held: () =>
    isBeside.value ||
    isAnyModalOpen.value ||
    openDropdownId.value !== null ||
    isTokenTooltipOpen.value ||
    isHelped.value ||
    busy.value ||
    session.changingScene.value ||
    audio.playing.value,
  reveal,
  fail: () => answer(RATING_FAILED),
  nobody() {
    audio.stop();
    session.waitForReader();
  },
});

/** With the time over there is nothing to choose, and dragging would seem to. */
const drag = computed(() => (options.value && !clock.late.value ? dragOf(options.value) : undefined));

/** Answers already in an event: the end can be reached again after "Undo" or ten more words. */
let counted = 0;
watch(status, (value, before) => {
  if (options.value?.rounds) {
    if (before === 'loading') void rounds.load();
    else if (before === 'rest' && unsent.value === 0) void rounds.refresh();
  }
  if (value === 'card' && before === 'loading') {
    posthog.capture('study_session_started', { cards: progress.value.total - progress.value.done, anki: session.hasAnki() });
  }
  const given = answers.value - counted;
  if (value !== 'done' || given <= 0) return;
  posthog.capture('study_session_finished', { answers: given });
  counted += given;
  // Without the numbers of the end it cannot tell what changed.
  const seen = summary.value && JSON.stringify([settings.value, summary.value]);
  if (!offline.value) void offlineStudy.refresh(seen ?? undefined);
});

const { state: ankiNow } = useKnownAnkiDeck();
const { keep } = useSessionUndo();
keep(null, fullPath);
/** With everything saved there is nothing more to see here: the start page says what comes next. When that page says that
 * there are cards and none came, it is better to stay than to seem to do nothing. */
const isOver = computed(() => {
  if (status.value !== 'done' || !summary.value || unsent.value > 0) return false;
  return history.value.length > 0 || !canStudyToday(summary.value, settings.value, ankiDeck.value?.decks ?? [], Date.now());
});
watch(isOver, (over) => {
  if (!over) return;
  // It opens with the numbers of now, and not with the ones from before the session.
  start.settings.value = settings.value;
  start.summary.value = summary.value;
  if (ankiDeck.value) ankiNow.value = { ...ankiDeck.value, reader: account.userId };
  keep(session.lastDone(), fullPath);
  void router.replace(localePath('/study'));
});
</script>

<template>
  <div class="review-page" :class="{ 'is-changing': isChanging, 'is-folded': folded }">
    <StudySessionShell
      :session="asItShows"
      :title="t('study.title')"
      :buttons="options?.buttons ?? 2"
      :framed="framed !== null || (template !== null && !ours)"
      :wide="session.hasAnki() || framedCard !== null"
      :kept="card?.kept"
      :hide-waits="options?.waits === false"
      :clock="options?.clock"
      :late="clock.late.value"
      :round="round"
      :said="said"
      :leaving="isOver"
      @reveal="reveal"
      @answer="answer"
      @undo="undo"
    >
      <template #menu>
        <StudyMenuItem v-if="revealed && changeable && !changeable.kanji" :icon="mdiPencilOutline" :text="t('study.review.edit')" data-testid="study-edit-open" @click="openEdit()" />
        <StudyMenuItem v-if="card && !card.kept && card.schedule.state !== 'new'" :icon="mdiEraser" :text="t('study.review.restart')" data-testid="study-restart" @click="act('restart')" />
        <StudyMenuItem v-if="card && !card.kept" :icon="mdiCalendarArrowRight" :text="t('study.later.action')" data-testid="study-later" @click="act('later')" />
        <StudyMenuItem v-if="card && !card.kept" :icon="mdiPauseCircleOutline" :text="t(isOfNoWord(card) ? 'study.source.pause' : 'study.review.suspend')" data-testid="study-suspend" @click="act('suspend')" />
        <StudyMenuItem
          v-if="status === 'card'"
          :icon="mdiFlagCheckered"
          :text="t(isWrappingUp ? 'study.review.wrapUp.cancel' : 'study.review.wrapUp.start')"
          :disabled="!canWrapUp || undefined"
          data-testid="study-wrap-up"
          @click="session.wrapUp()"
        />
        <StudyMenuItem :icon="mdiKeyboardOutline" :text="t('study.review.shortcuts')" data-testid="study-shortcuts" @click="helping = true" />
        <StudyMenuItem v-if="status === 'card' && changeable" :icon="mdiCogOutline" :text="t('study.card.title')" data-testid="study-card-settings" @click="openChange" />
        <StudyMenuItem v-else :icon="mdiCogOutline" :text="t('study.nav.settings')" :to="localePath('/study/settings')" data-testid="study-to-settings" />
        <template v-if="ankiCard">
          <StudyMenuItem :icon="mdiCardsOutline" :text="t('ankiDeck.settings')" :to="localePath('/study/settings#anki')" data-testid="anki-deck-settings" />
          <p class="review__aside">{{ t('ankiDeck.review.edit') }}</p>
        </template>
        <template v-else-if="card && !card.kept">
          <hr class="nd-menu-divider" />
          <StudyMenuItem :icon="mdiTrashCanOutline" :text="t('study.review.remove')" danger data-testid="study-remove" @click="act('remove')" />
        </template>
      </template>

      <template #end>
        <StudyEndScreen
          :title="t(history.length > 0 ? 'study.end.title' : 'study.end.nothing')"
          :icon="unsent > 0 ? mdiCloudOffOutline : mdiCardsOutline"
          :pending="unsent"
        />
      </template>

      <template #notice>
        <p v-if="tooLate" class="review__notice" role="status" data-testid="anki-deck-too-late">{{ t('ankiDeck.review.tooLate') }}</p>
        <p v-else-if="message" class="review__notice" role="status" data-testid="study-message">{{ message }}</p>
        <!-- The card that goes says it to whoever sees it. -->
        <p v-else-if="actionMessage" class="sr-only" role="status" data-testid="study-did">{{ actionMessage }}</p>
        <i
          v-if="clock.bar.value"
          :key="clock.bar.value.id"
          class="review__time"
          :class="{ 'is-held': !clock.running.value, 'is-failing': revealed }"
          :style="{ animationDuration: `${clock.bar.value.seconds}s` }"
          aria-hidden="true"
          data-testid="study-timer"
        />
      </template>

      <template v-if="current && options && look">
        <StudyAnkiCard
          v-if="framedCard"
          :card="framedCard"
          :idle="!framed"
          :revealed="revealed && framed !== null"
          :label="cardLabel"
          :next="nextFramed"
          :reader="reader"
          :keys="keys"
          :drag="drag"
          :zoom="TEXT_SCALE[look.textSize]"
          @reveal="reveal"
          @play="audio.play"
          @answer="answer"
          @leave="leave"
        />
        <StudyTemplateCard
          v-if="chosen && drawnCard"
          :key="chosen"
          v-model:ours="ours"
          :template="chosen"
          :card="drawnCard"
          :idle="!template"
          :revealed="revealed && template !== null"
          :front="look.front"
          :hide-translation="look.hideTranslation"
          :dictionaries="look.dictionaries"
          :label="cardLabel"
          :next="nextToDraw"
          :keys="keys"
          :drag="drag"
          :zoom="TEXT_SCALE[look.textSize]"
          @reveal="reveal"
          @play="audio.play"
          @answer="answer"
        />

        <template v-if="card">
          <StudyReviewCard
            v-if="!framed && (!template || ours)"
            :key="card.key"
            :card="card"
            :revealed="revealed"
            :look="look"
            :playing="isPlaying"
            :heard="frontSounds.length > 0"
            :failed="audio.failed.value"
            :label="cardLabel"
            :drag="drag"
            @reveal="reveal"
            @play="replay"
            @word-play="audio.stop"
            @answer="answer"
            @search="openWord"
          />

          <StudySlippingHelp
            v-if="isHelped"
            :card="card"
            :busy="busy"
            @scene="openScenes"
            @note="openEdit(true)"
            @pause="act('suspend')"
            @dismiss="session.dismissHelp"
          />
        </template>

        <div v-if="hasTools" class="review__tools">
          <button
            v-if="framed"
            type="button"
            class="review__tool"
            :title="compact ? t('ankiDeck.review.replay') : undefined"
            :disabled="framedSounds.length === 0"
            data-testid="anki-deck-replay"
            @click="replay()"
          >
            <UiBaseIcon :path="mdiVolumeHigh" w="w-5" h="h-5" size="19" />
            <span class="review__tool-name">{{ t('ankiDeck.review.replay') }}</span>
          </button>
          <button v-if="canKnowAlready" type="button" class="review__tool" :disabled="busy" data-testid="study-known-already" @click="act('known')">
            <UiBaseIcon :path="mdiCheckAll" w="w-5" h="h-5" size="18" />
            {{ t('study.review.known') }}
          </button>
          <!-- With the cards of this device there is nobody to ask for any of it. -->
          <template v-if="card && revealed && !card.kept">
            <button
              v-if="hasScenes(changeable)"
              type="button"
              class="review__tool"
              :title="compact ? t('study.review.anotherScene') : undefined"
              :disabled="session.changingScene.value"
              data-testid="study-another-scene"
              @click="changeScene"
            >
              <UiBaseIcon :path="mdiImageRefreshOutline" w="w-5" h="h-5" size="19" />
              <span class="review__tool-name">{{ t('study.review.anotherScene') }}</span>
            </button>
            <button v-if="changeable?.scene" type="button" class="review__tool" :title="compact ? t('study.review.context') : undefined" data-testid="study-context" @click="openContext">
              <UiBaseIcon :path="mdiMovieOpenOutline" w="w-5" h="h-5" size="19" />
              <span class="review__tool-name">{{ t('study.review.context') }}</span>
            </button>
            <StudyMoreMenu v-if="!isOfNoWord(card)" id="nd-study-more" :label="t('study.review.more')" button-class="review__tool" test-id="study-more">
              <SearchDropdownItem v-if="(!card.kanji || card.kanji.parts) && !card.byEar && card.schedule.state !== 'new'" :text="t('study.listening.action')" :icon-path="mdiEarHearing" data-testid="study-by-ear" @click="byEar" />
              <SearchDropdownItem v-if="!card.kanji" :text="t('study.review.known')" :icon-path="mdiCheckAll" data-testid="study-known" @click="act('known')" />
              <SearchDropdownItem v-if="!card.kanji || revealed" :text="t('study.review.openWord')" :icon-path="mdiMagnify" data-testid="study-open-word" @click="openWord(card.word.headword)" />
            </StudyMoreMenu>
          </template>
        </div>
      </template>
    </StudySessionShell>
    <StudyCardWindow v-if="isChanging" v-model:folded="folded" :title="t(part ? partName(part) : 'study.card.title')" :back="part !== null" @back="part = null" @close="wantsChange = false" @escape="stepBack">
      <StudyCardSettings ref="form" v-model:page="part" :profiles="profiles" :card="cardInSight" :fixed="typeof card?.deck !== 'number'" :unseen="!session.revealed.value" stays />
    </StudyCardWindow>

    <StudyEditCard :open="editing" :card="card" :at-note="atNote" :saving="saving" @close="editing = false" @save="saveEdit" />
    <StudyCardsScenePicker v-if="card" :open="picking" :card="card" :saving="saving" @close="picking = false" @choose="keepScene" />
    <StudyShortcuts :open="helping" :four-buttons="options?.buttons === 4" :keys="options?.keys" :anki="ankiCard ? 'there' : framed ? 'here' : undefined" :no-word="card !== null && isOfNoWord(card)" @close="helping = false" />
    <LazySearchModalContext v-if="context" :sentence="context" @close="closeContext" />
    <LazyPlayerAudioPlayer v-if="context" />
  </div>
</template>

<style scoped>
/* The window of the settings floats over the page. Only a phone on its side has nowhere to move it: there each has a half. */
@media (max-width: 1000px) and (max-height: 480px) {
  .review-page.is-changing:not(.is-folded) {
    padding-inline-end: calc(min(46vw, 400px) + 16px);
  }

  .review-page.is-changing:not(.is-folded) :deep(:is(.review__tools, .review__grades)) {
    display: none;
  }
}

/* Half of the widest ones is as narrow as a phone upright. */
@media (min-width: 761px) and (max-width: 1000px) and (max-height: 480px) {
  .review-page.is-changing:not(.is-folded) :deep(.study-front__word) {
    font-size: calc(56px * var(--card-text));
  }

  .review-page.is-changing:not(.is-folded) :deep(.study-back__headword) {
    font-size: calc(46px * var(--card-text));
  }

  .review-page.is-changing:not(.is-folded) :deep(.study-back__top) {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* On a phone they are under it, and what is around the card leaves its room to them. */
@media (max-width: 760px) and (min-height: 481px) {
  .review-page.is-changing {
    display: flex;
    height: 100dvh;
    flex-direction: column;
    overflow: hidden;
  }

  .review-page.is-changing > :deep(.review) {
    width: 100%;
    height: auto;
    min-height: 0;
    flex: 1;
  }

  .review-page.is-changing :deep(:is(.review__bar, .review__notice, .review__grades)),
  .review-page.is-changing :deep(.review__body > :not(.review-card, .card-stage)) {
    display: none;
  }

  .review-page.is-changing :deep(.review__body) {
    justify-content: center;
    padding: 12px;
  }
}

/* The time there is to think, going away. */
.review__time {
  display: block;
  height: 3px;
  margin-bottom: 8px;
  border-radius: 999px;
  background: var(--ink-muted);
  transform-origin: left;
  animation: review-time linear forwards;
}

.review__time.is-failing {
  background: var(--accent);
}

.review__time.is-held {
  animation-play-state: paused;
}

.review__aside {
  padding: 8px 12px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--ink-muted);
}

@keyframes review-time {
  to {
    transform: scaleX(0);
  }
}
</style>
