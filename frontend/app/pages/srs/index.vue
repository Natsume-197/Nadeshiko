<script setup lang="ts">
import { mdiPlay } from '@mdi/js';
import { DECK_WAYS } from '~/composables/useNewDeck';
import type { StudySettingsPatch } from '~/utils/study';
import { canStudyToday, cardsOf, glanceOf } from '~/utils/studyDecks';
import { patienceFor } from '~/utils/studyDevice';
import { FIRST_STEPS_SHOWN } from '~/utils/studyFirstSteps';
import { keptFor } from '~/utils/studyOffline';

definePageMeta({ robots: false, middleware: ['locale-preference'] });

/** The numbers are as good as new for so long, if nothing is done here. */
const FRESH_MS = 10_000;
const BEGINNING_DAYS = 7;
/** They have an address, so that going back in the browser leaves them. */
const FIRST_STEPS = '#first-steps';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const account = userStore();
const { openLoginModal } = useLoginModal();
const study = useStudy();
const { settings, summary, calendar, loading, failed } = study;
const lastTime = useLastHome(study);
const offline = useOfflineStudy();

useSeoMeta({ title: () => t('study.title'), description: () => t('study.intro.text') });

const starting = ref(false);
/** The decks of their Anki that they study here too. */
const anki = useAnkiDeck();
/** Words begun since the last time go to their deck in Anki, if the reader wants that. */
const own = useAnkiOwn();
watch(
  () => summary.value?.cards,
  (cards) => {
    if (cards && import.meta.client && anki.isOffered.value) void own.keepUp();
  },
  { immediate: true },
);
/** Answers that wait on this device, for the server or for their Anki. */
const unsent = computed(() => study.unsent.value + anki.unsent.value);

const { today, decks } = useStudyDecks(summary);
const isFirstVisit = computed(() => summary.value?.decks.length === 0 && summary.value.cards === 0);
/** The first steps are for whoever has just begun: nobody who has studied for longer needs them. */
const hasFirstSteps = computed(() => {
  if (!FIRST_STEPS_SHOWN || !settings.value || !summary.value || settings.value.options.introduced) return false;
  const { since, day } = summary.value;
  return since === null || day - since < BEGINNING_DAYS;
});
async function saveFirstSteps(patch: StudySettingsPatch) {
  // The numbers of today depend on how many new words it has.
  if ((await study.saveSettings(patch)) && patch.newPerDay !== undefined) await study.load();
}
const actions = useDeckActions(study, anki.load);
useKeepDeck(() => decks.value, anki.load);
/** The ones that their Anki has yet to bring. When one comes, its words are no longer asked with the cards of here. */
const awaited = computed(() => anki.decks.value.filter(({ status }) => status === 'asked').length);
anki.lookWhile(() => awaited.value > 0);
watch(awaited, (now, before) => {
  if (now < before) void study.load();
});
// The cards kept in this device have to know what they show now.
anki.lookAtKept(() => offline.refresh());
const open = useOpenDecks(() => decks.value.map(({ id }) => id));
const newDeck = useNewDeck();
/** The address can open the window of a new deck: `#anki`. */
function openWay() {
  const way = DECK_WAYS.find((one) => route.hash === `#${one}`);
  if (!way || !account.isLoggedIn) return;
  newDeck.value = { way };
  void router.replace({ path: route.path, query: route.query });
}
onMounted(openWay);
watch(() => route.hash, openWay);
const windows = useTemplateRef<InstanceType<typeof import('~/components/study/decks/Windows.vue').default>>('windows');

/** What was done, here or somewhere else, since the numbers of the days were read. */
const answered = computed(() => JSON.stringify([summary.value?.today, summary.value?.counts, summary.value?.cards]));

const { paces, busy: changingPace, isSettling, choose: setPace } = useCatchUpPaces(study);

/** They have decks of their Anki, and nobody knows yet what is in them. */
const isAnkiComing = computed(() => anki.asking.value && decks.value.some((deck) => deck.anki !== null));
/** How many cards there are today is on its way, and the rest is here already. */
const isComing = computed(() => isSettling.value || isAnkiComing.value || lastTime.isOld.value);
watch(
  () =>
    isComing.value || lastTime.isShown.value
      ? null
      : [settings.value, summary.value, calendar.value, anki.known.value],
  (all) => all && lastTime.keep(),
);

/** The header counts the same as the page. */
const { tell } = useStudyWaiting();
watch(
  () => (summary.value && !isComing.value ? glanceOf(summary.value, anki.decks.value) : undefined),
  (now) => now !== undefined && tell(now),
  { immediate: true },
);

/** Nothing is on its way that could change what there is to study. */
const isStill = computed(() => {
  const isBusy = starting.value || loading.value || study.isChanging.value || changingPace.value || anki.busy.value;
  return !isBusy && !failed.value && !isComing.value && !lastTime.isShown.value;
});
const first = useFirstCards(() => {
  if (!isStill.value || !settings.value?.started || !summary.value) return null;
  const isAny = canStudyToday(summary.value, settings.value, anki.decks.value, Date.now());
  return isAny ? JSON.stringify([settings.value, summary.value, anki.decks.value]) : null;
});

async function studyMore(count: number, deck?: number) {
  starting.value = true;
  const saved = await study.askForMore(count, deck);
  starting.value = false;
  if (saved) await router.push(localePath(deck === undefined ? '/srs/learn' : `/srs/learn?deck=${deck}`));
}

/** Takes away the extra words of today that they have not begun. */
async function dropExtra() {
  starting.value = true;
  if (await study.saveSettings({ options: { extraNew: null } })) await study.load();
  starting.value = false;
}

const { last, undo } = useSessionUndo();
/** Back to the card they answered last, which ended its session. */
async function takeBack() {
  starting.value = true;
  const session = await undo();
  if (session) await router.push(session);
  else await loadAll();
  starting.value = false;
}

/** What of their words comes here depends on the decks of their Anki, so all the numbers are read again with it. */
async function changeAnki(change: () => Promise<unknown>) {
  await change();
  await study.load();
}

/** What this device has to go on with when the server does not answer. Undefined while nobody has looked. */
const kept = ref<Awaited<ReturnType<typeof keptFor>>>();
const isOutOfReach = computed(() => (loading.value ? Boolean(kept.value) : failed.value && kept.value !== undefined));
/** For the signed-in reader, whoever that is by now. */
async function load() {
  if (!account.isLoggedIn) return;
  lastTime.show();
  const look = async () => {
    kept.value = await keptFor(Number(account.userId));
  };
  kept.value = undefined;
  const patience = setTimeout(look, patienceFor(5_000));
  await study.load();
  clearTimeout(patience);
  lastTime.isBehind.value = false;
  if (failed.value) return look();
  lastTime.isShown.value = false;
  void offline.refresh(JSON.stringify([settings.value, summary.value]));
}
const loadAll = () => Promise.all([load(), anki.load()]);
const onOnline = () => (failed.value || unsent.value > 0) && loadAll();
onMounted(() => {
  void load();
  window.addEventListener('online', onOnline);
});
onBeforeUnmount(() => window.removeEventListener('online', onOnline));
watch(() => account.userId, load);
// They may have studied somewhere else.
useComingBack(() => {
  const isFresh = study.isCurrent() && Date.now() - study.readAt.value < FRESH_MS;
  if (!loading.value && !isFresh) void load();
});
</script>

<template>
  <StudyHomeFirstStepsPage v-if="hasFirstSteps && settings && route.hash === FIRST_STEPS" :settings="settings" @save="saveFirstSteps" @close="router.replace({ path: route.path, query: route.query })" />
  <StudyArea v-else :alone="!account.isLoggedIn" :titled="!account.isLoggedIn">
    <StudyHomeWelcome v-if="!account.isLoggedIn" @start="openLoginModal('study')" />

    <div v-else-if="(!settings || !summary || isSettling || lastTime.isShown.value || lastTime.isOld.value) && isOutOfReach" class="study__wait">
        <p v-if="kept">{{ kept === 'cards' ? t('study.offline.home') : t('study.offline.done') }}</p>
        <p v-else>{{ t('study.review.loadFailed') }}</p>
        <NuxtLink v-if="kept === 'cards'" :to="localePath('/srs/learn')" class="nd-btn-accent study__start" data-testid="study-start-offline">
          <UiBaseIcon :path="mdiPlay" size="22" />
          {{ t('study.today.start') }}
        </NuxtLink>
        <button type="button" class="nd-btn" @click="load">{{ t('study.review.retry') }}</button>
    </div>
    <StudyHomeSkeleton v-else-if="!settings || !summary" />

    <div v-else-if="isFirstVisit" class="study">
      <StudyHomeFirstSteps v-if="hasFirstSteps" @start="router.push({ hash: FIRST_STEPS })" @away="saveFirstSteps({ options: { introduced: true } })" />
      <StudyHomeFirstVisit />
    </div>

    <div v-else class="study">
      <StudyHomeFirstSteps v-if="hasFirstSteps" @start="router.push({ hash: FIRST_STEPS })" @away="saveFirstSteps({ options: { introduced: true } })" />
      <p v-if="unsent > 0" class="study__unsent" role="status" data-testid="study-unsent">
        {{ t('study.review.unsent', { count: unsent }, unsent) }}
        <button type="button" class="nd-btn nd-btn-sm" :disabled="loading" @click="loadAll">{{ t('study.review.retry') }}</button>
      </p>
      <StudyHomeDaySkeleton v-if="isComing" />
      <StudyHomeToday
        v-else-if="today"
        :today="today"
        :decks="decks"
        :summary="summary"
        :settings="settings"
        :paces="paces"
        :last="last"
        :busy="starting || changingPace"
        @near="first.prepare()"
        @more="studyMore"
        @fewer="dropExtra"
        @pace="setPace"
        @undo="takeBack"
      />
      <!-- There is nothing to draw until they answer their first card. -->
      <StudyHomeCharts
        v-if="summary.since !== null && today"
        v-model="calendar"
        :revision="answered"
        :today="cardsOf(today)"
        :days="settings.options.calendar"
        :due="settings.options.forecast"
        :coming="isComing"
        class="study__charts"
      />
      <StudyDecksTable
        :decks="decks"
        :summary="summary"
        :settings="settings"
        :is-open="open.isOpen"
        :busy="starting || anki.busy.value"
        :coming="isComing"
        class="study__decks"
        @near="first.prepare"
        @more="(deck, count) => studyMore(count, deck.id)"
        @create="newDeck = {}"
        @toggle="open.toggle($event.id)"
        @settings="windows?.settings($event)"
        @add="newDeck = { deck: { id: $event.id, name: $event.name } }"
        @rename="windows?.rename($event)"
        @remove="windows?.remove($event)"
        @order-decks="study.orderDecks"
        @order="(deck, ids) => study.orderSources(deck.id, ids)"
        @source="(deck, source) => windows?.source(deck, source)"
        @active="actions.setActive"
        @remove-source="actions.removeSource"
        @episode="(deck, source, change) => study.setSourceEpisode(deck.id, source, change)"
        @resume-anki="(resumed) => changeAnki(() => anki.resume(resumed.flatMap(({ view }) => view?.id ?? [])))"
        @turn-on-fsrs="({ view }) => view && changeAnki(() => anki.choose(view.name))"
        @leave-kept="({ kept: left }) => left && anki.leaveKept(left.id)"
      />
      <StudyDecksWindows ref="windows" :study="study" :actions="actions" :decks="decks" :settings="settings" :outside="anki.outside" />
    </div>
  </StudyArea>
</template>

<style scoped>
.study {
  display: grid;
  gap: 20px;
}

.study__wait {
  display: grid;
  justify-items: center;
  gap: 16px;
  padding-block: 80px;
  text-align: center;
  color: var(--ink-muted);
}

.study__start {
  height: 48px;
  padding-inline: 24px;
}

.study__unsent {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  font-size: 14px;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .study {
    gap: 16px;
  }

  /* On a phone the decks go before the charts. */
  .study__decks {
    order: 1;
  }

  .study__charts {
    order: 2;
  }
}
</style>
