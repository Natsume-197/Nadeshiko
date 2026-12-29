<script setup lang="ts">
import { mdiAlertCircleOutline, mdiFileOutline, mdiOpenInNew, mdiPowerPlugOutline } from '@mdi/js';
import type { ImportedCard } from '@brigadasos/nadeshiko-shared/studyImport';
import WelcomeAnkiAddon from '~/components/welcome/AnkiAddon.vue';
import type { ImportProblem } from '~/composables/useStudyImport';
import { useOpenAnki } from '~/composables/useOpenAnki';
import type { AnkiWordNote } from '~/composables/useVocabulary';
import { studiedSearch } from '~/utils/ankiSearch';
import { deviceTimeZone } from '~/utils/study';
import { type AnkiChoice, mainDeck } from '~/utils/studyImport/anki';
import { whyNotRead } from '~/utils/studyImport/ankiRefusal';
import { EXPORT_PAGES } from '~/utils/studyImport/apps';
import { openFile, openLiveAnki, type OtherApp } from '~/utils/studyImport/reading';
import { appIcon, WORD_APPS, type WordApp } from '~/utils/welcome';

/** Brings the words of another app into the reader's vocabulary. Their reviews stay there. */
const props = defineProps<{ app: WordApp; busy: boolean; about?: string }>();
const emit = defineEmits<{ brought: []; skip: [] }>();

const { t } = useI18n();
const { importJitenFile, importJpdb, importWaniKani, importFromAnkiConnect, importAnkiFile, working, ankiProgress } =
  useVocabulary();
const anki = ankiStore();
const openAnki = useOpenAnki();
const canAsk = useCanAskAnki();
const addon = useAnkiAddon();

/** Days between reviews from which Anki calls a card mature. */
const MATURE_DAYS = 21;
/** What each way of Anki needs. Our add-on is not told in steps: it goes on with each thing they do. */
const CONNECT = ['study.import.remedy.open', 'study.import.remedy.addon', 'study.import.live.asks'];
const STEPS: Record<WordApp, string[]> = {
  anki: ['study.import.how.anki1', 'welcome.ankiExport', 'study.import.how.last'],
  wanikani: ['welcome.wanikaniSettings', 'welcome.wanikaniToken'],
  jpdb: ['study.import.how.jpdb1', 'welcome.jpdbKey'],
  jiten: ['study.import.how.jiten1', 'study.import.how.jiten2', 'study.import.how.last'],
};
const PAGES: Partial<Record<WordApp, string>> = {
  ...EXPORT_PAGES,
  wanikani: 'https://www.wanikani.com/settings/personal_access_tokens',
};

const name = computed(() => WORD_APPS[props.app]);
type Way = 'file' | 'connect' | 'addon';
/** How their words can come from Anki. AnkiConnect only answers on its own computer. */
const ways = computed<Way[]>(() => {
  if (props.app !== 'anki') return ['file'];
  const hasAddon = Boolean(addon.place) || addon.isLinked.value;
  return ['file', ...(canAsk.value ? (['connect'] as const) : []), ...(hasAddon ? (['addon'] as const) : [])];
});
const picked = ref<Way>();
/** Whoever has already connected their Anki does not need a file. */
const way = computed<Way>({
  get: () => picked.value ?? (props.app === 'anki' && addon.isLinked.value ? 'addon' : 'file'),
  set: (to) => {
    picked.value = to;
    problem.value = null;
  },
});
const steps = computed(() => (way.value === 'connect' ? CONNECT : STEPS[props.app]));
onMounted(() => {
  if (props.app === 'anki') void addon.ensure();
});

const withKey = computed(() => props.app === 'wanikani' || props.app === 'jpdb');
const keyName = computed(() =>
  props.app === 'wanikani' ? t('vocabulary.imports.wanikaniTokenLabel') : t('welcome.key', { app: name.value }),
);
const key = ref('');
const problem = ref<ImportProblem | 'wrongKey' | 'unstudied' | null>(null);
const reading = ref<'file' | 'anki' | 'cards' | null>(null);
/** The Anki they have opened, to choose from. */
const opened = shallowRef<{ from: OtherApp; overview: NonNullable<OtherApp['overview']>; live: boolean } | null>(null);

const PHASES: Record<string, string> = { reading: 'cards', uploading: 'sending', applying: 'checking' };
const waiting = computed(() => Boolean(reading.value) || working.value || props.busy);
const doing = computed(() => reading.value ?? PHASES[ankiProgress.value?.phase ?? ''] ?? 'applying');
const share = computed(() => {
  const { done = 0, total = 0 } = ankiProgress.value ?? {};
  return done && total ? done / total : null;
});

const heading = useTemplateRef<HTMLElement>('heading');
// What had the focus is gone with its form.
watch([opened, waiting], async () => {
  await nextTick();
  heading.value?.focus({ preventScroll: true });
});

let left = false;
function close() {
  opened.value?.from.close();
  opened.value = null;
}
onBeforeUnmount(() => {
  left = true;
  close();
});

async function read<T>(what: 'file' | 'anki' | 'cards', how: () => Promise<T>): Promise<T | undefined> {
  problem.value = null;
  reading.value = what;
  try {
    return await how();
  } catch (error) {
    problem.value = whyNotRead(error);
  } finally {
    reading.value = null;
  }
}

async function bring(run: () => Promise<{ matched: number } | null>) {
  problem.value = null;
  const brought = await run();
  if (brought?.matched) emit('brought');
  else if (brought) problem.value = 'empty';
}

function offer(from: OtherApp, live: boolean) {
  const { overview } = from;
  if (overview?.decks.some(({ kinds }) => kinds.some(({ notes, fresh }) => notes > fresh))) {
    opened.value = { from, overview, live };
    return;
  }
  from.close();
  problem.value = 'unstudied';
}

/** What is in the file says which app it is from, wherever they were told to look for it. */
async function takeFile(file: File) {
  const from = await read('file', () => openFile(file, deviceTimeZone()));
  if (left) return from?.close();
  if (from?.source === 'anki') return offer(from, false);
  from?.close();
  // A copy of Jiten without the words has their numbers, and that is enough here.
  if (from?.source === 'jiten' || problem.value === 'noReadings') await bring(() => importJitenFile(file));
  else if (from?.source === 'jpdb') await bring(() => importJpdb({ reviewsFile: file }));
  else if (from) problem.value = 'unknown';
}
const { pick } = useFilePick(takeFile);

async function askAnki() {
  const from = await read('anki', async () => openLiveAnki(await openAnki(), deviceTimeZone()));
  if (from && !left) offer(from, true);
}

async function cardsOf({ read: choose, chunk }: OtherApp, choice: AnkiChoice): Promise<ImportedCard[]> {
  const { cards: total } = await choose(choice, () => {});
  const cards: ImportedCard[] = [];
  while (cards.length < total) cards.push(...JSON.parse((await chunk(cards.length)).body).cards);
  return cards;
}
const noteOf = ({ word, reading: said, days, reviews, paused = false }: ImportedCard): AnkiWordNote => ({
  noteId: 0,
  rawWord: word,
  rawReading: said,
  intervalDays: days ?? 0,
  reps: Math.max(1, reviews?.length ?? 0),
  lapses: 0,
  isLeech: false,
  cardCount: 1,
  suspendedCount: Number(paused),
  suspended: paused,
});

async function choose(choice: AnkiChoice) {
  if (!opened.value) return;
  const { from, overview, live } = opened.value;
  if (live) {
    const kinds = mainDeck(overview, choice)?.kinds.filter(({ kind }) => choice.fields[kind]) ?? [];
    const main = kinds.sort((a, b) => b.notes - a.notes)[0]?.kind ?? '';
    return bring(() =>
      importFromAnkiConnect({
        serverAddress: anki.activeProfile?.serverAddress ?? 'http://127.0.0.1:8765',
        decksQuery: studiedSearch(overview, choice),
        wordField: choice.fields[main] ?? '',
        wordFields: choice.fields,
        matureIntervalDays: MATURE_DAYS,
      }),
    );
  }
  const cards = await read('cards', () => cardsOf(from, choice));
  if (cards && !left) await bring(() => importAnkiFile(cards.map(noteOf)));
}

async function useKey() {
  const apiKey = key.value.trim();
  if (!apiKey || waiting.value) return;
  await bring(async () => {
    const brought =
      props.app === 'jpdb'
        ? await importJpdb({ apiKey }, false)
        : await importWaniKani({ apiKey, minKnownStage: 5, includeLearning: true }, false);
    if (!brought) problem.value = 'wrongKey';
    return brought;
  });
}
const drop = useTemplateRef<{ choose: () => void }>('drop');
/** With an Anki that does not answer, a file is the way. */
async function chooseFile() {
  way.value = 'file';
  await nextTick();
  drop.value?.choose();
}
</script>

<template>
  <img :src="appIcon(app)" width="60" height="60" alt="" class="icon" />
  <h1 ref="heading" data-next tabindex="-1">{{ t('welcome.bring', { app: name }) }}</h1>
  <p v-if="about" class="about">{{ about }}</p>
  <fieldset v-if="ways.length > 1" v-show="!opened && !waiting" class="ways">
    <legend class="sr-only">{{ t('welcome.whichWay') }}</legend>
    <label v-for="id in ways" :key="id">
      <input v-model="way" type="radio" name="welcome-way" :value="id" class="sr-only" />
      <img v-if="id === 'addon'" src="/logo-38d6e06a.webp" width="26" height="26" alt="" />
      <UiBaseIcon v-else :path="id === 'file' ? mdiFileOutline : mdiPowerPlugOutline" size="26" />
      <b>{{ id === 'connect' ? 'AnkiConnect' : t(`welcome.${id}`) }}</b>
      <small>{{ t(`welcome.${id}About`) }}</small>
    </label>
  </fieldset>
  <div class="bring">
    <StudyImportWait
      v-if="waiting"
      class="wait"
      :label="t(`study.import.wait.${doing}`)"
      :share="share"
      :about="t(`study.import.wait.${doing}`)"
    />
    <StudyImportChoice
      v-if="opened"
      v-show="!waiting"
      :overview="opened.overview"
      :problem="null"
      only-studied
      @next="choose"
      @cancel="close"
    />
    <WelcomeAnkiAddon v-else-if="way === 'addon'" v-show="!waiting" @brought="emit('brought')" @skip="emit('skip')" />
    <form v-else v-show="!waiting" @submit.prevent="useKey">
      <ol>
        <li v-for="(step, index) in steps" :key="step">
          {{ t(step) }}
          <a v-if="index === 0 && PAGES[app] && way === 'file'" :href="PAGES[app]" target="_blank" rel="noopener noreferrer">
            {{ t('study.import.file.open', { app: name }) }}<UiBaseIcon :path="mdiOpenInNew" size="14" />
          </a>
        </li>
      </ol>
      <template v-if="withKey">
        <input
          v-model="key"
          type="password"
          autocomplete="off"
          class="nd-input"
          :aria-label="keyName"
          :placeholder="keyName"
          aria-describedby="welcome-key"
        />
        <button type="submit" class="nd-btn-accent" :disabled="!key.trim()">{{ t('welcome.bringWords') }}</button>
        <small id="welcome-key">{{ t('welcome.keyNotKept') }}</small>
        <label v-if="app === 'jpdb'" class="other">
          {{ t('welcome.orReviews') }}
          <input type="file" class="sr-only" accept=".json,application/json" @change="pick" />
        </label>
      </template>
      <button v-else-if="way === 'connect'" type="button" class="nd-btn-accent" @click="askAnki">
        {{ t('study.import.live.button') }}
      </button>
      <!-- Phones do not know the files of Anki by their ending, and would not let the reader choose one. -->
      <StudyNewDrop
        v-else
        ref="drop"
        :title="t('study.import.file.choose')"
        :about="t('study.import.file.drop')"
        :accept="app === 'anki' ? undefined : '.json,application/json'"
        @file="takeFile"
      />
      <p v-if="problem === 'wrongKey' || problem === 'unstudied'" role="alert">
        <UiBaseIcon :path="mdiAlertCircleOutline" size="20" />{{ t(`welcome.${problem}`) }}
      </p>
      <StudyImportProblem v-else-if="problem" :problem="problem" :app="name" @file="chooseFile" />
    </form>
  </div>
</template>

<style scoped>
.about {
  margin-top: 6px;
  color: var(--ink-muted);
  text-wrap: balance;
}
.icon {
  margin: 0 auto 14px;
  border-radius: 24%;
  box-shadow: 0 0 0 1px var(--line);
}
.ways {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  margin-top: 24px;
}
.ways label {
  display: grid;
  justify-items: center;
  align-content: start;
  gap: 2px;
  padding: 14px 5px 12px;
  text-align: center;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 11px;
  font-size: 15px;
  line-height: 1.35;
  cursor: pointer;
}
.ways label:hover {
  border-color: var(--line-hover);
}
.ways label:has(:checked) {
  border-color: var(--red);
  background: color-mix(in srgb, var(--red) 9%, var(--panel));
}
.ways label:focus-within {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}
.ways :is(img, svg) {
  margin-bottom: 6px;
}
.ways img {
  border-radius: 7px;
}
.ways b {
  font-size: 14px;
}
.ways small {
  font-size: 13px;
}
.ways + .bring {
  margin-top: 10px;
}
.bring {
  margin-top: 26px;
  text-align: start;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 11px;
  overflow: hidden;
  font-size: 15px;
  line-height: 1.55;
}
/* In place of the form, with its margins. */
.bring .wait {
  padding-top: 20px;
}
form {
  display: grid;
  gap: 16px;
  padding: 20px;
}
ol {
  display: grid;
  gap: 12px;
  counter-reset: step;
}
li {
  position: relative;
  padding-inline-start: 36px;
  counter-increment: step;
}
li::before {
  content: counter(step);
  position: absolute;
  inset-inline-start: 0;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1px solid var(--line);
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}
p {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 14px;
}
p > :first-child {
  flex-shrink: 0;
  color: var(--study-learn);
}
a,
.other {
  text-decoration: underline;
  text-underline-offset: 3px;
}
a {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
form :where(.nd-input, .nd-btn, .nd-btn-accent) {
  min-height: 46px;
  font-size: 15px;
}
small {
  font-size: 14px;
  color: var(--ink-muted);
}
.other {
  cursor: pointer;
}
.other:focus-within {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}
@media (max-width: 719px) {
  .bring {
    margin-top: 20px;
  }
  .ways {
    margin-top: 18px;
  }
  form {
    padding: 16px;
  }
}
</style>
