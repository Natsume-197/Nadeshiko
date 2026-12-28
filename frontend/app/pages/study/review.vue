<script setup lang="ts">
import {
  mdiCalendarArrowRight,
  mdiCardsOutline,
  mdiCheckAll,
  mdiCloudOffOutline,
  mdiCogOutline,
  mdiEarHearing,
  mdiImageRefreshOutline,
  mdiKeyboardOutline,
  mdiMagnify,
  mdiMovieOpenOutline,
  mdiPauseCircleOutline,
  mdiPencilOutline,
  mdiRestart,
  mdiTrashCanOutline,
  mdiVolumeHigh,
} from '@mdi/js';
import { RATING_FAILED, RATING_KNEW, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { SearchResult } from '~/types/search';
import { useCardClock } from '~/composables/useCardClock';
import { useStudyView } from '~/composables/useStudyView';
import { usePlayerStore } from '~/stores/player';
import { type DeckCard, deckSounds, isDeckCard } from '~/utils/ankiDeck';
import { handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { buildWordSearchPath } from '~/utils/routes';
import {
  type CardAction,
  sceneResult,
  sceneSound,
  soundsOf,
  type StudyCard,
  type StudyScene,
  wordSound,
} from '~/utils/study';
import { TEXT_SCALE } from '~/utils/studyCardFace';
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
const { heard, deck, ahead } = query;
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
  heard: Number(heard) || undefined,
  deck: only,
  hasAnki: deckHere?.anki !== null,
  rounds: rounds.session,
});
/** An episode and tomorrow's cards are no part of them. */
const round = computed(() => (heard !== undefined || ahead !== undefined ? null : rounds.view.value));
const { practiseByEar } = useStudyWords();
const { compact } = useStudyView();
const { status, current, card, ankiCard, revealed, settings, cardSettings, summary, ankiDeck, answers, progress, history, tooLate } = session;
const { lastAction, unsent, offline, busy } = session;
const offlineStudy = useOfflineStudy();

const options = computed(() => settings.value?.options ?? null);
const audio = useSceneAudio(() => options.value?.soundSpeed ?? 1);
/** The same with what the deck of the card changes. */
const look = computed(() => cardSettings.value?.options ?? null);
const { templateOf } = useCardTemplates();
/** The designs of the community come from another site, which the cards of this device do without, and none of them has
 * a front to listen to. */
const isDrawn = (one: StudyCard) => !one.kanji && !one.kept && !one.byEar;
const chosen = computed(() => templateOf(look.value?.template));
const template = computed(() => (card.value && isDrawn(card.value) ? chosen.value : null));
/** Our own card on the table: the reader's choice, or because the template they chose did not come out. */
const ours = ref(false);
const nextCards = shallowRef<StudyCard[]>([]);
const nextToDraw = computed(() => nextCards.value.filter((next) => !next.kanji && !next.byEar));
const keys = computed(() => keysInUse(options.value?.keys));
const nextAnkiCards = shallowRef<DeckCard[]>([]);
/** The cards in the frames that draw them, one of the template and one of Anki. While it is another card that is on the
 * table, the last one or the first to come: the frame waits for the next one, ready. */
const templateCard = shallowRef<StudyCard | null>(null);
const framedCard = shallowRef<DeckCard | null>(null);
const context = shallowRef<SearchResult | null>(null);
const editing = ref(false);
const atNote = ref(false);
const picking = ref(false);
const saving = ref(false);
const helping = ref(false);
const message = ref('');

const cardLabel = computed(() =>
  t('study.review.cardOf', { number: progress.value.done + 1, total: progress.value.total }),
);
const actionMessage = computed(() =>
  lastAction.value ? t(`study.review.did.${lastAction.value.action}`, { word: lastAction.value.word }) : '',
);

/** What sounds by itself with a side of the card on the table. */
function heardOn(side: 'front' | 'back'): string[] {
  if (ankiCard.value) {
    return ankiCard.value.rules.autoplay === false ? [] : deckSounds(ankiCard.value, side === 'front' ? 'q' : 'a');
  }
  if (card.value?.kanji && side === 'front') return [];
  return card.value && look.value ? soundsOf(card.value, side, look.value) : [];
}
const frontSounds = computed(() => heardOn('front'));
/** All there is to hear of a card of Anki. With the answer, the question's come first, as there. */
const ankiSounds = computed(() =>
  ankiCard.value
    ? [...deckSounds(ankiCard.value, 'q'), ...(revealed.value ? deckSounds(ankiCard.value, 'a') : [])]
    : [],
);

const playScene = (speed = 1) => audio.play(card.value && sceneSound(card.value), speed);
/** Before the answer, only what the front has to say. */
function replay(speed = 1) {
  if (ankiCard.value) audio.play(ankiSounds.value);
  else if (revealed.value || card.value?.kanji?.skill === 'writing') playScene(speed);
  else audio.play(frontSounds.value, speed);
}
function playWord() {
  const sound = card.value && wordSound(card.value);
  if (sound && (revealed.value || frontSounds.value.includes(sound))) audio.play(sound);
}
const isPlaying = computed(
  () =>
    audio.playing.value &&
    (!revealed.value || (card.value !== null && audio.sounding.value === sceneSound(card.value))),
);

function reveal() {
  if (revealed.value) return;
  session.reveal();
  message.value = '';
  if (!ankiCard.value) return audio.goOnWith(heardOn('back'));
  // Anki stops the question to say the answer.
  audio.stop();
  audio.play(heardOn('back'));
}

function answer(given: StudyRating) {
  if (clock.justShown()) return;
  const rating = clock.late.value ? RATING_FAILED : given;
  audio.stop();
  if (options.value?.vibrate) navigator.vibrate?.(rating === RATING_FAILED ? [20, 60, 20] : 20);
  session.answer(rating);
}

watch(current, () => {
  const next = session.nextCards(AHEAD);
  nextCards.value = next.filter((one): one is StudyCard => !isDeckCard(one)).slice(0, WORDS_AHEAD);
  nextAnkiCards.value = next.filter(isDeckCard);
  const own = [...(card.value ? [card.value] : []), ...nextCards.value].filter(isDrawn);
  if (template.value || !templateCard.value) templateCard.value = own[0] ?? null;
  framedCard.value = ankiCard.value ?? framedCard.value ?? nextAnkiCards.value[0] ?? null;
  const { picture, frontSound, backSound } = look.value ?? {};
  audio.preload(nextCards.value, {
    pictures: chosen.value === null && picture !== 'never',
    words: frontSound === 'new' || frontSound === 'word' || backSound === 'word' || backSound === 'both',
    others: nextAnkiCards.value.flatMap((one) => [...deckSounds(one, 'q'), ...deckSounds(one, 'a')]),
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
  return run(session.undo);
};
function leave() {
  audio.stop();
  session.leave();
}

/** Whether there are scenes of ours to choose from. With one of their own nobody knows until they are asked for. */
const hasScenes = (card: StudyCard | null) => Boolean(card?.scene || card?.own);

const changeScene = () =>
  run(async () => {
    if (!revealed.value || !hasScenes(card.value) || card.value?.kept) return;
    const changed = await session.changeScene();
    if (changed === null) return;
    posthog.capture('study_scene_changed', { found: changed });
    if (changed) playScene();
    else message.value = t('study.review.noOtherScene');
  });

const act = (action: CardAction) => {
  if (card.value?.kanji && (action === 'known' || action === 'ignore')) return;
  if (!card.value || card.value.kept) return;
  audio.stop();
  posthog.capture('study_card_action', { action });
  return run(() => session.act(action));
};

/** A second card for this word, by ear. */
const byEar = () =>
  run(async () => {
    if (card.value) message.value = await practiseByEar(card.value.key, card.value.word.headword);
  });

function openContext() {
  const scene = card.value?.scene;
  if (!revealed.value || !scene || card.value?.kept) return;
  audio.stop();
  context.value = sceneResult(scene);
}
function closeContext() {
  context.value = null;
  player.hidePlayer();
}

const openEdit = (note = false) => {
  if (!revealed.value || !card.value || card.value.kept || card.value.kanji) return;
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
  revealed: () => revealed.value,
  options: () => options.value,
  held: () =>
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
const isStill = computed(() => options.value?.swipe === false || clock.late.value);

/** Answers already in an event: the end can be reached again after "Undo" or ten more words. */
let counted = 0;
watch(status, (value, before) => {
  if (options.value?.rounds) {
    if (before === 'loading') void rounds.load();
    else if (before === 'rest' && unsent.value === 0) void rounds.refresh();
  }
  if (value === 'card' && before === 'loading') {
    if (heard !== undefined) posthog.capture('study_heard_started', { words: progress.value.total - progress.value.done });
    else posthog.capture('study_session_started', { cards: progress.value.total - progress.value.done, anki: session.hasAnki() });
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
  <div>
    <StudySessionShell
      :session="session"
      :title="t('study.title')"
      :buttons="options?.buttons ?? 2"
      :framed="ankiCard !== null || (template !== null && !ours)"
      :wide="session.hasAnki()"
      :kept="card?.kept"
      :hide-waits="options?.waits === false"
      :clock="options?.clock"
      :keys="options?.keys"
      :late="clock.late.value"
      :round="round"
      :leaving="isOver"
      @reveal="reveal"
      @answer="answer"
      @undo="undo"
    >
      <template #end>
        <StudyEndScreen
          :title="t(history.length > 0 ? 'study.end.title' : 'study.end.nothing')"
          :icon="unsent > 0 ? mdiCloudOffOutline : mdiCardsOutline"
          :pending="unsent"
        />
      </template>

      <template #notice>
        <p v-if="tooLate" class="review__notice" role="status" data-testid="anki-deck-too-late">{{ t('ankiDeck.review.tooLate') }}</p>
        <p v-else-if="message || actionMessage" class="review__notice" role="status" data-testid="study-message">{{ message || actionMessage }}</p>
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
          :idle="!ankiCard"
          :revealed="revealed && ankiCard !== null"
          :label="cardLabel"
          :next="nextAnkiCards"
          :reader="reader"
          :keys="keys"
          :still="isStill"
          :zoom="TEXT_SCALE[look.textSize]"
          @reveal="reveal"
          @play="audio.play"
          @answer="(knew) => answer(knew ? RATING_KNEW : RATING_FAILED)"
          @leave="leave"
        />
        <StudyTemplateCard
          v-if="chosen && templateCard"
          v-model:ours="ours"
          :template="chosen"
          :card="templateCard"
          :idle="!template"
          :revealed="revealed && template !== null"
          :front="look.front"
          :hide-translation="look.hideTranslation"
          :label="cardLabel"
          :next="nextToDraw"
          :keys="keys"
          :still="isStill"
          :zoom="TEXT_SCALE[look.textSize]"
          @reveal="reveal"
          @play="audio.play"
          @answer="(knew) => answer(knew ? RATING_KNEW : RATING_FAILED)"
        />

        <div v-if="ankiCard" class="review__tools">
          <button
            type="button"
            class="review__tool"
            :title="compact ? t('ankiDeck.review.replay') : undefined"
            :disabled="ankiSounds.length === 0"
            data-testid="anki-deck-replay"
            @click="replay()"
          >
            <UiBaseIcon :path="mdiVolumeHigh" w="w-5" h="h-5" size="19" />
            <span class="review__tool-name">{{ t('ankiDeck.review.replay') }}</span>
          </button>
          <StudyMoreMenu id="nd-anki-deck-more" :label="t('study.review.more')" button-class="review__tool" width="min-w-56 max-w-72" test-id="anki-deck-more">
            <SearchDropdownItem :text="t('study.review.shortcuts')" :icon-path="mdiKeyboardOutline" data-testid="anki-deck-shortcuts" @click="helping = true" />
            <SearchDropdownItem :text="t('study.nav.settings')" :icon-path="mdiCogOutline" @click="router.push(localePath('/study/settings'))" />
            <SearchDropdownItem :text="t('ankiDeck.settings')" :icon-path="mdiCardsOutline" data-testid="anki-deck-settings" @click="router.push(localePath('/study/settings#anki'))" />
            <p class="review__aside">{{ t('ankiDeck.review.edit') }}</p>
          </StudyMoreMenu>
        </div>

        <template v-if="card">
          <StudyReviewCard
            v-if="!template || ours"
            :key="card.key"
            :card="card"
            :revealed="revealed"
            :look="look"
            :playing="isPlaying"
            :heard="frontSounds.length > 0"
            :failed="audio.failed.value"
            :label="cardLabel"
            :still="isStill"
            @reveal="reveal"
            @play="replay"
            @word-play="audio.stop"
            @answer="(knew) => answer(knew ? RATING_KNEW : RATING_FAILED)"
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

          <div v-if="!revealed && !card.kanji && card.schedule.state === 'new' && !card.kept" class="review__tools">
            <button type="button" class="review__tool" :disabled="busy" data-testid="study-known-already" @click="act('known')">
              <UiBaseIcon :path="mdiCheckAll" w="w-5" h="h-5" size="18" />
              {{ t('study.review.known') }}
            </button>
          </div>

          <!-- With the cards of this device there is nobody to ask for any of it. -->
          <div v-if="revealed && !card.kept" class="review__tools">
            <button
              v-if="hasScenes(card)"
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
            <button v-if="card.scene" type="button" class="review__tool" :title="compact ? t('study.review.context') : undefined" data-testid="study-context" @click="openContext">
              <UiBaseIcon :path="mdiMovieOpenOutline" w="w-5" h="h-5" size="19" />
              <span class="review__tool-name">{{ t('study.review.context') }}</span>
            </button>
            <button v-if="!card.kanji" type="button" class="review__tool" :title="compact ? t('study.review.edit') : undefined" data-testid="study-edit-open" @click="openEdit()">
              <UiBaseIcon :path="mdiPencilOutline" w="w-5" h="h-5" size="18" />
              <span class="review__tool-name">{{ t('study.review.edit') }}</span>
            </button>
            <StudyMoreMenu id="nd-study-more" :label="t('study.review.more')" button-class="review__tool" test-id="study-more">
              <SearchDropdownItem :text="t('study.later.action')" :icon-path="mdiCalendarArrowRight" data-testid="study-later" @click="act('later')" />
              <SearchDropdownItem v-if="(!card.kanji || card.kanji.parts) && !card.byEar && card.schedule.state !== 'new'" :text="t('study.listening.action')" :icon-path="mdiEarHearing" data-testid="study-by-ear" @click="byEar" />
              <SearchDropdownItem v-if="!card.kanji" :text="t('study.review.known')" :icon-path="mdiCheckAll" data-testid="study-known" @click="act('known')" />
              <SearchDropdownItem :text="t('study.review.suspend')" :icon-path="mdiPauseCircleOutline" data-testid="study-suspend" @click="act('suspend')" />
              <SearchDropdownItem :text="t('study.review.restart')" :icon-path="mdiRestart" data-testid="study-restart" @click="act('restart')" />
              <SearchDropdownItem :text="t('study.review.remove')" :icon-path="mdiTrashCanOutline" danger data-testid="study-remove" @click="act('remove')" />
              <SearchDropdownItem v-if="!card.kanji || revealed" :text="t('study.review.openWord')" :icon-path="mdiMagnify" data-testid="study-open-word" @click="openWord(card.word.headword)" />
              <SearchDropdownItem :text="t('study.review.shortcuts')" :icon-path="mdiKeyboardOutline" data-testid="study-shortcuts" @click="helping = true" />
              <SearchDropdownItem :text="t('study.nav.settings')" :icon-path="mdiCogOutline" data-testid="study-to-settings" @click="router.push(localePath('/study/settings'))" />
            </StudyMoreMenu>
          </div>
        </template>
      </template>
    </StudySessionShell>

    <StudyEditCard :open="editing" :card="card" :at-note="atNote" :saving="saving" @close="editing = false" @save="saveEdit" />
    <StudyCardsScenePicker v-if="card" :open="picking" :card="card" :saving="saving" @close="picking = false" @choose="keepScene" />
    <StudyShortcuts :open="helping" :four-buttons="options?.buttons === 4" :keys="options?.keys" :anki="ankiCard !== null" @close="helping = false" />
    <LazySearchModalContext v-if="context" :sentence="context" @close="closeContext" />
    <LazyPlayerAudioPlayer v-if="context" />
  </div>
</template>

<style scoped>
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
