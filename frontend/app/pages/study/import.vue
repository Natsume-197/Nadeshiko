<script setup lang="ts">
import { mdiArrowLeft } from '@mdi/js';
import { IMPORT_SOURCES, type StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { APP_NAMES } from '~/utils/studyImport/apps';
import { DOWNLOADED_DECK, takeImport } from '~/utils/studyImport/handOver';

definePageMeta({
  robots: false,
  middleware: ['study-reader', 'locale-preference'],
});

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { settings, load: loadStudy } = useStudy();
const job = useStudyImport();
const { recent, current, work, problem, share, source, overview, left, ordering, expected } = job;
const addon = useAnkiAddon();
const files = useStudyFiles();

useSeoMeta({ title: () => `${t('study.import.title')} · ${t('study.title')}` });

/** The app they chose. It is in the address, so that Back goes to the others. */
const from = computed(() => IMPORT_SOURCES.find((one) => one === route.query.from) ?? null);
/** A deck that someone else made, which has no history of theirs. */
const isDownloaded = computed(() => from.value === 'anki' && route.query.deck === DOWNLOADED_DECK.deck);

/** What is on its way from Anki is shown where Anki was chosen. The other apps can be used meanwhile. */
const isExpecting = computed(() => from.value === 'anki' && Boolean(expected.value) && !current.value && !work.value);

const heading = computed(() => {
  const status = current.value?.status;
  if (status === 'checking' || status === 'applying') return t(`study.import.wait.${status}`);
  if (status === 'ready') return t('study.import.found.title');
  if (status === 'done') return t('study.import.done.title');
  if (status === 'undone') return t('study.import.undo.done');
  if (status) return t('study.import.problem.failed');
  if (work.value === 'choosing') return t('study.import.choose.title');
  if (work.value) return t(`study.import.wait.${work.value}`);
  if (isExpecting.value) return t('study.import.addon.waiting');
  if (!from.value) return t('study.import.app.title');
  if (isDownloaded.value) return t('study.new.anki.downloaded');
  // There is more than a file to choose when their Anki is connected.
  return from.value === 'anki' && addon.names.value
    ? t('study.import.cards')
    : t('study.import.file.title', { app: APP_NAMES[from.value] });
});
/** The server is at work, and what is missing can still change. */
const isWaiting = computed(() => current.value !== null && current.value.status !== 'done');
/** Nobody is choosing an app or a file any more. */
const isGoing = computed(() => Boolean(current.value || work.value));
/** They have not said yet where their cards are. */
const isFirst = computed(() => !isGoing.value && !from.value);
/** What a screen reader says of each step. That a file has no history is said before anything else in it. */
const spoken = computed(() => {
  if (!isGoing.value) return '';
  return overview.value?.noHistory && work.value === 'choosing'
    ? `${heading.value} ${t(isDownloaded.value ? 'study.import.downloaded.noHistory' : 'study.import.choose.noHistory')}`
    : heading.value;
});
/** What to know meanwhile. */
const aboutWait = computed(() => {
  if (work.value === 'anki') return t('study.import.live.asks');
  return work.value === 'sending' ? t('study.export.stay') : undefined;
});
/** The last one lost its page before the server had all of it. */
const isHalfway = computed(
  () => !isGoing.value && recent.value[0]?.status === 'receiving' && recent.value[0].id !== expected.value?.id,
);

// What had the focus goes away with its step, and the next one begins at its title.
const title = useTemplateRef<HTMLElement>('title');
watch(
  heading,
  () => {
    if (document.activeElement === document.body) title.value?.focus();
  },
  { flush: 'post' },
);

// A file can be from another app than the one they said.
watch(source, (app) => {
  if (app && app !== from.value) void router.replace({ query: { from: app } });
});
// Back, while the file is still open here.
watch(from, (app) => {
  if (!app && work.value && work.value !== 'sending') void job.leave();
});

async function more() {
  await job.leave();
  await router.push({ query: {} });
}

const undoing = ref<StudyImport | null>(null);
function undo() {
  const one = undoing.value;
  undoing.value = null;
  if (one) void job.undo(one);
}

onMounted(() => {
  // Chosen already in the window of a new deck.
  const file = takeImport();
  if (file) void job.readFile(file);
  void addon.ensure();
  void job.load();
  void files.load();
  if (!settings.value) void loadStudy();
});
useLeaveOnSignOut();
</script>

<template>
  <StudyArea :page="t('study.import.title')" titled>
    <p v-if="isFirst" class="study-import__lead">{{ t('study.import.lead') }}</p>

    <section class="nd-study-box study-import">
      <header>
        <NuxtLink
          v-if="!isGoing && !isFirst"
          :to="{ query: {} }"
          class="nd-study-icon study-import__back"
          :aria-label="t('study.import.file.other')"
          :title="t('study.import.file.other')"
          data-testid="study-import-back"
        >
          <UiBaseIcon :path="mdiArrowLeft" w="w-5" h="h-5" :size="20" />
        </NuxtLink>
        <h2 ref="title" tabindex="-1" data-testid="study-import-heading">{{ heading }}</h2>
      </header>
      <p class="sr-only" role="status">{{ spoken }}</p>
      <p v-if="isFirst && expected" class="study-import__note" data-testid="study-import-expected">
        <NuxtLink :to="{ query: { from: 'anki' } }" class="underline">{{ t('study.import.addon.waiting') }}</NuxtLink>
      </p>
      <p v-if="isHalfway" class="study-import__note" data-testid="study-import-halfway">{{ t('study.import.halfway') }}</p>

      <template v-if="current">
        <StudyImportWait
          v-if="current.status === 'checking' || current.status === 'applying'"
          :label="heading"
          :share="current.progress"
          :about="t('study.import.wait.leave')"
        />
        <StudyImportFound
          v-else-if="current.status === 'ready'"
          :key="`${current.id}-${settings?.started}`"
          :one="current"
          :left="left[current.id] ?? {}"
          :started="settings?.started ?? false"
          :busy="ordering"
          @bring="job.apply"
          @cancel="job.leave"
        />
        <StudyImportDone
          v-else
          :one="current"
          :busy="ordering"
          @undo="undoing = current"
          @more="more"
          @go-on="job.goOn"
          @cancel="job.leave"
        />
      </template>
      <StudyImportChoice
        v-else-if="work === 'choosing' && overview"
        :overview="overview"
        :problem="problem"
        :downloaded="isDownloaded"
        @next="job.bring"
        @cancel="job.leave"
      />
      <StudyImportWait
        v-else-if="work && work !== 'choosing'"
        :label="heading"
        :share="share"
        :about="aboutWait"
      >
        <p v-if="problem" role="alert" data-testid="study-import-problem">{{ t('study.import.problem.lost') }}</p>
        <div class="study-import__actions">
          <button v-if="problem" type="button" class="nd-btn-accent" data-testid="study-import-go-on" @click="job.send">
            {{ t('study.import.goOn') }}
          </button>
          <button type="button" class="nd-btn nd-study-btn" data-testid="study-import-cancel" @click="job.leave">{{ t('study.edit.cancel') }}</button>
        </div>
      </StudyImportWait>
      <StudyImportWait
        v-else-if="isExpecting"
        :label="heading"
        :share="expected?.share ?? null"
        :about="t('study.import.addon.waitingAbout')"
      >
        <div class="study-import__actions">
          <button type="button" class="nd-btn nd-study-btn" data-testid="study-import-forget" @click="job.forget">{{ t('study.edit.cancel') }}</button>
        </div>
      </StudyImportWait>
      <StudyImportFile v-else-if="from" :key="from" :source="from" :problem="problem" :downloaded="isDownloaded" @file="job.readFile" @anki="job.readAnki" />
      <StudyImportApps v-else-if="!work" />
    </section>

    <StudyImportMissing v-if="!work && !isWaiting" :open-anki="job.openAnki" />

    <StudyImportRecent v-if="!isGoing" :imports="recent" :busy="ordering" @undo="undoing = $event" />

    <CommonConfirmModal
      :visible="undoing !== null"
      :title="t('study.import.undo.title')"
      :description="t(undoing?.kept ? 'ankiDeck.keep.undo' : 'study.import.undo.text')"
      :confirm-label="t('study.review.undo')"
      @confirm="undo"
      @cancel="undoing = null"
    />
  </StudyArea>
</template>

<style scoped>
.study-import__lead {
  max-width: 70ch;
  margin-top: 4px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.study-import {
  margin-top: 20px;
  overflow: hidden;
}

.study-import > header {
  display: flex;
  min-height: 60px;
  align-items: center;
  gap: 10px;
  padding: 12px 20px;
}

.study-import__back {
  margin-inline-start: -8px;
}

.study-import h2 {
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
  outline: none;
}

.study-import__note {
  padding: 0 20px 16px;
  font-size: 14px;
  color: var(--ink-muted);
}

.study-import__actions {
  display: flex;
  gap: 10px;
}

.study-import__actions > button {
  height: 40px;
  padding-inline: 18px;
  border-radius: 10px;
  font-size: 14px;
}

@media (max-width: 640px) {
  .study-import > header {
    padding-inline: 16px;
  }

  .study-import__note {
    padding-inline: 16px;
  }
}
</style>
