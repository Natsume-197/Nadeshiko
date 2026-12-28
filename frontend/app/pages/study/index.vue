<script setup lang="ts">
import { mdiPlay } from '@mdi/js';
import { DECK_WAYS } from '~/composables/useNewDeck';
import { moreWordsToday } from '~/utils/study';
import { cardsOf } from '~/utils/studyDecks';
import { patienceFor } from '~/utils/studyDevice';
import { keptFor } from '~/utils/studyOffline';

definePageMeta({ robots: false, middleware: ['locale-preference'] });

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const account = userStore();
const { openLoginModal } = useLoginModal();
const study = useStudy();
const { settings, summary, loading, failed } = study;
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

/** More new words, today only. */
async function studyMore(count: number) {
  if (!settings.value || !summary.value) return;
  starting.value = true;
  const saved = await study.saveSettings(moreWordsToday(settings.value, summary.value, count));
  starting.value = false;
  if (saved) await router.push(localePath('/study/review'));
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
  const look = async () => {
    kept.value = await keptFor(Number(account.userId));
  };
  kept.value = undefined;
  const patience = setTimeout(look, patienceFor(5_000));
  await study.load();
  clearTimeout(patience);
  if (failed.value) await look();
  else void offline.refresh(JSON.stringify([settings.value, summary.value]));
}
const loadAll = () => Promise.all([load(), anki.load()]);
const onOnline = () => (failed.value || unsent.value > 0) && loadAll();
onMounted(() => {
  void load();
  window.addEventListener('online', onOnline);
});
onBeforeUnmount(() => window.removeEventListener('online', onOnline));
watch(() => account.userId, load);
</script>

<template>
  <StudyArea :alone="!account.isLoggedIn" :titled="!account.isLoggedIn">
    <StudyHomeWelcome v-if="!account.isLoggedIn" @start="openLoginModal('study')" />

    <div v-else-if="!settings || !summary || isSettling" class="study__wait">
      <template v-if="isOutOfReach">
        <p v-if="kept">{{ kept === 'cards' ? t('study.offline.home') : t('study.offline.done') }}</p>
        <p v-else>{{ t('study.review.loadFailed') }}</p>
        <NuxtLink v-if="kept === 'cards'" :to="localePath('/study/review')" class="nd-btn-accent study__start" data-testid="study-start-offline">
          <UiBaseIcon :path="mdiPlay" size="22" />
          {{ t('study.today.start') }}
        </NuxtLink>
        <button type="button" class="nd-btn" @click="load">{{ t('study.review.retry') }}</button>
      </template>
      <span v-else class="nd-spinner study__spinner" role="status" :aria-label="t('study.loading')" />
    </div>

    <StudyHomeFirstVisit v-else-if="isFirstVisit" />

    <div v-else class="study">
      <p v-if="unsent > 0" class="study__unsent" role="status" data-testid="study-unsent">
        {{ t('study.review.unsent', { count: unsent }, unsent) }}
        <button type="button" class="nd-btn nd-btn-sm" :disabled="loading" @click="loadAll">{{ t('study.review.retry') }}</button>
      </p>
      <StudyHomeToday
        v-if="today"
        :today="today"
        :decks="decks"
        :summary="summary"
        :settings="settings"
        :paces="paces"
        :last="last"
        :busy="starting || loading || changingPace"
        @more="studyMore"
        @pace="setPace"
        @undo="takeBack"
      />
      <!-- There is nothing to draw until they answer their first card. -->
      <StudyHomeCharts
        v-if="summary.since !== null && today"
        :revision="answered"
        :today="cardsOf(today)"
        :days="settings.options.calendar"
        :due="settings.options.forecast"
        class="study__charts"
      />
      <StudyDecksTable
        :decks="decks"
        :summary="summary"
        :settings="settings"
        :is-open="open.isOpen"
        :busy="starting || anki.busy.value"
        class="study__decks"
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

.study__spinner {
  width: 28px;
  height: 28px;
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
