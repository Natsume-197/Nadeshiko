<script setup lang="ts">
import { mdiArrowLeft, mdiChevronRight, mdiVolumeHigh, mdiPlay } from '@mdi/js';
import { START_LEVELS } from '@brigadasos/nadeshiko-shared/startLevels';
import { IMPORT_SOURCES } from '@brigadasos/nadeshiko-shared/studyImport';
import { WORD_TEST_LENGTH } from '@brigadasos/nadeshiko-shared/wordTest';
import WelcomeFeatures from '~/components/welcome/Features.vue';
import WelcomeDeck from '~/components/welcome/Deck.vue';
import WelcomeGoals from '~/components/welcome/Goals.vue';
import WelcomeShows from '~/components/welcome/Shows.vue';
import WelcomeElsewhere from '~/components/welcome/Elsewhere.vue';
import WelcomeHello from '~/components/welcome/Hello.vue';
import WelcomeImport from '~/components/welcome/Import.vue';
import { appIcon, inFigures, WORD_APPS } from '~/utils/welcome';

definePageMeta({ layout: 'review', robots: false, middleware: ['auth', 'welcome', 'locale-preference'] });
const { t, locale } = useI18n();
useSeoMeta({ title: () => t('welcome.title') });
const {
  ready,
  step,
  level,
  pool,
  answers,
  question,
  missed,
  revealed,
  result,
  total,
  undone,
  busy,
  failed,
  zero,
  app,
  brought,
  learning,
  working,
  play,
  playing,
  sounding,
  seconds,
  load,
  go,
  choose,
  startImport,
  goals,
  shows,
  deck,
  parts,
  name,
  toggleGoal,
  toggleShow,
  asksElsewhere,
  skipped,
  from,
  studyWith,
  stayInAnki,
  withAnki,
  withoutDeck,
  away,
  inAnki,
  afterGoals,
  afterResult,
  makeDeck,
  bring,
  answer,
  advance,
  back,
  skip,
  save,
  undo,
  open,
} = useWelcome();
const reached = computed(
  () =>
    ({ hello: 0, goal: 4, shows: 6, level: 8, import: from.value === 'level' ? 50 : 94, test: 10 + 4 * answers.value.length, result: 92, elsewhere: 94, deck: 96, features: 100 })[
      step.value
    ],
);
/** Only the arrow back takes them back, the bar and the screens both. Any other way on, as to the apps they study
 * with from their deck, goes forward: the bar never shrinks for an answer they gave. */
const backing = ref(false);
const elsewhere = useTemplateRef<{ back: () => boolean }>('elsewhere');
async function goBack() {
  if (elsewhere.value?.back()) return;
  backing.value = true;
  try {
    await back();
    await nextTick();
  } finally {
    backing.value = false;
  }
}
const progress = ref(reached.value);
watch(reached, (to) => {
  progress.value = backing.value ? to : Math.max(progress.value, to);
});
const item = computed(() => question.value?.item);
const done = computed(() => answers.value.length - Number(revealed.value));
const length = computed(() => Math.min(pool.value?.words.length ?? WORD_TEST_LENGTH, WORD_TEST_LENGTH));
const format = (number: number) => inFigures(number, locale.value);
const extra = computed(() => total.value - (START_LEVELS.find((l) => l.id === level.value)?.words ?? 0));
const greetings = computed(() => zero.value || (result.value?.sentences ?? 0) < 12 || !result.value?.scenes.length);
const lines = computed(() =>
  greetings.value ? pool.value?.greetings : result.value?.scenes.map((scene) => ({ scene, romaji: '' })),
);
const heading = computed(() => {
  if (undone.value) return total.value ? 'welcome.restored' : 'welcome.undone';
  return brought.value ? 'welcome.brought' : 'welcome.known';
});
/** How many of the words they brought count as known. */
const counted = computed(() => {
  if (!learning.value) return 'welcome.counted';
  return total.value ? 'welcome.countedSome' : 'welcome.stillLearning';
});
/** Only their words came. Whoever wants to go on here with their reviews brings them apart, if their app gives them. */
const { path: ankiPath } = useAnkiDoor();
const reviews = computed(() => {
  if (app.value === 'anki') return ankiPath.value;
  const source = IMPORT_SOURCES.find((one) => one === app.value);
  return source && `/study/import?from=${source}`;
});
const shares = computed(() => (undone.value ?? result.value)?.bars ?? []);

const page = useTemplateRef<HTMLElement>('page');
// The button that was pressed is gone with its screen: without this, the keyboard starts again from the top.
const focusNext = () => page.value?.querySelector<HTMLElement>('[data-next]')?.focus({ preventScroll: true });
watch([step, app, revealed, () => answers.value.length], async () => {
  await nextTick();
  focusNext();
});
/** The screen on show: while one goes, it keeps its width until the next comes in, so it does not jump as it leaves. */
const shown = ref(step.value);
watch(ready, () => {
  shown.value = step.value;
});
/** A screen comes in from the right going on, and from the left going back with the arrow. */
const way = ref<'forward' | 'back'>('forward');
watch(step, () => {
  way.value = backing.value ? 'back' : 'forward';
});
</script>

<template>
  <div ref="page" class="welcome" :class="{ wide: ['hello', 'shows', 'deck', 'features'].includes(shown) }" :aria-busy="busy">
    <!-- Only around the greeting; going on, they fade away. -->
    <Transition name="words" type="transition"><WelcomeWords v-if="ready && step === 'hello'" /></Transition>
    <header>
      <button v-if="step !== 'hello'" type="button" class="lead" :aria-label="t('welcome.back')" :disabled="busy || working" @click="goBack">
        <UiBaseIcon :path="mdiArrowLeft" size="22" />
      </button>
      <div
        class="track"
        role="progressbar"
        :aria-label="t('study.review.progress')"
        :aria-valuenow="progress"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div :style="{ width: progress + '%' }"></div>
      </div>
      <button v-if="step === 'level' || step === 'test'" type="button" class="skip" :disabled="busy" @click="skip">
        {{ t('welcome.skip') }}
      </button>
    </header>
    <Transition v-if="ready" :name="way" mode="out-in" @before-enter="shown = step" @after-enter="focusNext">
      <WelcomeHello v-if="step === 'hello'" :busy="busy" @start="go('goal')" @later="skip" />
      <WelcomeGoals
        v-else-if="step === 'goal'"
        :goals="goals"
        :pool="pool"
        :busy="busy"
        @toggle="toggleGoal"
        @next="afterGoals"
        @none="
          goals.splice(0);
          go('level');
        "
      />
      <WelcomeShows v-else-if="step === 'shows'" :shows="shows" :busy="busy" @toggle="toggleShow" @next="go('level')" />
      <WelcomeElsewhere
        v-else-if="step === 'elsewhere'"
        ref="elsewhere"
        class="narrow"
        :asked="asksElsewhere"
        :anki="away === 'anki'"
        :busy="busy"
        @choose="studyWith"
        @words="stayInAnki"
        @file="open('cards', '/study/import?from=anki')"
        @next="withAnki"
      />
      <WelcomeDeck
        v-else-if="step === 'deck'"
        :name="name"
        :parts="parts"
        :missed="missed.length"
        :made="deck !== null"
        :asked="brought || skipped"
        :busy="busy"
        @make="makeDeck"
        @without="withoutDeck"
        @elsewhere="go('elsewhere')"
      />
      <section v-else-if="step === 'level'" class="narrow">
        <h1 data-next tabindex="-1">{{ t('welcome.title') }}</h1>
        <p>{{ t('welcome.subtitle') }}</p>
        <div class="levels">
          <button
            v-for="option in [{ id: undefined, words: 0 }, ...START_LEVELS]"
            :key="option.id ?? 'zero'"
            type="button"
            :disabled="busy"
            @click="choose(option.id)"
          >
            <span
              >{{ t('welcome.' + (option.id ?? 'zero'))
              }}<small>{{ t('welcome.' + (option.id ?? 'zero') + 'Hint') }}</small></span
            >
            <span v-if="option.words" class="positive">{{ t('welcome.words', { count: format(option.words) }) }}</span>
          </button>
          <button type="button" class="import" :disabled="busy" @click="startImport">
            <span class="apps">
              <img v-for="(_, id) in WORD_APPS" :key="id" :src="appIcon(id)" width="21" height="21" alt="" />
            </span>
            <span class="import-caption"
              >{{ t('welcome.import') }}<small>{{ t('welcome.sources') }}</small></span
            >
            <UiBaseIcon :path="mdiChevronRight" size="20" class="shrink-0 text-ink-muted" />
          </button>
        </div>
      </section>
      <section v-else-if="step === 'import'" class="narrow">
        <template v-if="app">
          <WelcomeImport :key="app" :app="app" :busy="busy" :about="inAnki ? t('welcome.onlyWords') : undefined" @brought="bring" @skip="skip" />
          <button v-if="inAnki" type="button" class="leave" :disabled="busy || working" @click="skip">
            {{ t('welcome.elsewhere.later') }}
          </button>
        </template>
        <template v-else>
          <h1 data-next tabindex="-1">{{ t('welcome.where') }}</h1>
          <p>{{ t('welcome.onlyWords') }}</p>
          <div class="levels">
            <button v-for="(name, id) in WORD_APPS" :key="id" type="button" class="app" @click="app = id">
              <img :src="appIcon(id)" width="44" height="44" alt="" />
              <span class="import-caption"
                >{{ name }}<small>{{ t(`welcome.${id}Way`) }}</small></span
              >
              <UiBaseIcon :path="mdiChevronRight" size="20" class="shrink-0 text-ink-muted" />
            </button>
          </div>
        </template>
      </section>
      <section v-else-if="step === 'test'" class="narrow quiz">
        <h1>{{ t('welcome.question') }}</h1>
        <p>{{ t('welcome.length', { count: length }) }} {{ done ? t('welcome.progress', { count: done }) : '' }}</p>
        <article v-if="item" :key="item.id" :data-next="revealed ? undefined : ''" tabindex="-1">
          <div class="still">
            <img :src="item.scene.image" alt="" />
            <button
              v-if="revealed"
              type="button"
              :aria-label="t('welcome.listen')"
              class="play"
              @click="play(item.scene.audio)"
            >
              <UiBaseIcon :path="mdiVolumeHigh" size="19" />
            </button>
            <span
              v-if="revealed && playing"
              class="playing"
              :style="seconds ? { animationDuration: `${seconds}s` } : undefined"
            ></span>
          </div>
          <div class="body" aria-live="polite">
            <div lang="ja" class="sentence">
              {{ item.scene.before }}<strong>{{ question?.madeUp ? item.madeUp : item.scene.said }}</strong
              >{{ item.scene.after }}
            </div>
            <div class="meaning">
              <small v-if="!revealed">{{ t('welcome.hint') }}</small>
              <template v-else-if="question?.madeUp">
                <b>{{ t('welcome.fake') }}</b>
                <small>{{ t('welcome.real', { word: item.word, meaning: item.meaning }) }}</small>
              </template>
              <template v-else>
                <div>
                  <span lang="ja">{{ item.reading }}</span> · <b>{{ item.meaning }}</b>
                </div>
                <small>{{ item.scene.translation }}</small>
              </template>
            </div>
            <div v-if="!revealed" class="actions">
              <button type="button" :disabled="busy" @click="answer(false)">{{ t('welcome.no') }}</button>
              <button type="button" class="yes" :disabled="busy" @click="answer(true)">{{ t('welcome.yes') }}</button>
            </div>
            <div v-else class="actions">
              <button type="button" data-next class="primary" :disabled="busy" @click="advance">
                {{ t('welcome.next') }}
              </button>
            </div>
          </div>
        </article>
      </section>
      <section v-else-if="step === 'result'" aria-live="polite">
        <template v-if="result">
          <h1 data-next tabindex="-1">{{ t(heading, { count: format(total + learning) }, total + learning) }}</h1>
          <p v-if="undone && !total">{{ t('welcome.later') }}</p>
          <p v-else-if="!undone && !brought && answers.length && extra >= 50" class="positive">
            {{ t('welcome.extra', { count: format(extra) }) }}
          </p>
          <div
            v-if="total || !learning"
            class="chart"
            role="img"
            :aria-label="t('welcome.bars', { values: shares.map((n) => Math.round(n * 100)).join(', ') })"
          >
            <div v-for="(share, i) in shares" :key="i">
              <span :style="{ height: share * 100 + '%' }"></span>
            </div>
          </div>
          <div v-if="total || !learning" class="scale">
            <span>{{ t('welcome.common') }}</span
            ><span>{{ t('welcome.rare') }}</span>
          </div>
          <template v-if="brought">
            <small>{{ t(counted, { count: format(total) }, total) }}</small>
            <button v-if="reviews" type="button" class="reviews" :disabled="busy" @click="open('cards', reviews)">
              {{ t('welcome.reviewsToo') }}
            </button>
          </template>
          <small v-else>
            {{ undone ? '' : t('welcome.estimate') }}
            <button
              type="button"
              class="underline underline-offset-4 font-semibold text-ink ms-2"
              :disabled="busy"
              @click="undone ? save() : undo()"
            >
              {{ t(undone ? 'welcome.redo' : 'study.review.undo') }}
            </button>
          </small>
        </template>
        <div v-if="lines?.length" :class="{ 'opacity-50': undone }">
          <component :is="zero ? 'h1' : 'h2'" :data-next="zero ? '' : undefined" tabindex="-1">{{ t(greetings ? 'welcome.familiar' : 'welcome.follow') }}</component>
          <p class="ratio">{{ greetings ? t('welcome.voices') : t('welcome.ratio', { count: result?.sentences }) }}</p>
          <div class="scenes">
            <button v-for="{ scene, romaji } in lines" :key="scene.id" type="button" @click="play(scene.audio)">
              <span class="still"
                ><img :src="scene.image" alt="" /><span class="play"
                  ><UiBaseIcon :path="playing && sounding === scene.audio ? mdiVolumeHigh : mdiPlay" size="18" /></span
              ></span>
              <span class="line"
                ><b lang="ja">{{ scene.before }}{{ scene.said }}{{ scene.after }}</b
                ><small v-if="romaji">{{ romaji }}</small
                ><small>{{ scene.translation }}</small></span
              >
            </button>
          </div>
        </div>
        <h1 v-else-if="zero">{{ t('welcome.zero') }}</h1>
        <button type="button" class="primary mt-6" :disabled="busy" @click="afterResult">
          {{ t('welcome.continue') }}
        </button>
      </section>
      <div v-else class="last">
        <i18n-t keypath="welcome.features" tag="h1" scope="global" data-next tabindex="-1"
          ><template #name><span class="text-brand">Nadeshiko</span></template></i18n-t
        >
        <p>{{ t('welcome.try') }}</p>
        <WelcomeFeatures
          :pool="pool"
          :missed="missed"
          :zero="zero"
          :known="total"
          :busy="busy"
          @open="open"
          @play="play"
        />
        <footer>
          <template v-if="deck !== null">
            <button type="button" class="primary finish" :disabled="busy" @click="open('review', `/study/review?deck=${deck}`)">
              {{ t('welcome.firstReview') }}
            </button>
            <button type="button" class="leave" :disabled="busy" @click="open()">{{ t('welcome.helloLater') }}</button>
          </template>
          <button v-else type="button" class="primary finish" :disabled="busy" @click="open()">{{ t('welcome.finish') }}</button>
        </footer>
      </div>
    </Transition>
    <div v-if="!pool || failed" class="mt-6 text-ink-muted" role="status">
      <button v-if="failed" type="button" class="nd-btn" @click="load">{{ t('study.review.retry') }}</button>
      <span v-else-if="!['hello', 'goal', 'shows', 'level', 'elsewhere', 'deck'].includes(step)">{{ t('common.loading') }}</span>
    </div>
  </div>
</template>

<style scoped>
.welcome {
  --width: 796px;
  padding: 10px 0 32px;
  text-align: center;
  --panel: var(--study-panel, var(--card-background));
  --green: light-dark(#276d48, #8fc7a3);
  --red: var(--accent);
  color: var(--ink);
}
.wide {
  --width: 1024px;
  padding-bottom: 0;
}
.welcome > :not(.words) {
  position: relative;
  z-index: 1;
}
.welcome > :where(:not(.words)),
.last > * {
  margin-inline: auto;
  width: min(100% - 32px, var(--width));
}
.welcome > .last,
.last > footer {
  width: 100%;
}
/* Going on from the greeting, the words fade away. */
.words-leave-active {
  transition: opacity 500ms ease-out;
}
.words-leave-to {
  opacity: 0;
}
/* Between screens. Each tier of motion of the site shortens it or leaves only the fade. */
.forward-enter-active,
.back-enter-active {
  transition:
    opacity 240ms ease-out,
    transform 320ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.forward-leave-active,
.back-leave-active {
  transition:
    opacity 150ms ease-in,
    transform 150ms ease-in;
}
.forward-enter-from,
.back-leave-to {
  opacity: 0;
  transform: translateX(28px);
}
.forward-leave-to,
.back-enter-from {
  opacity: 0;
  transform: translateX(-28px);
}
[tabindex='-1'] {
  outline: none;
}
header {
  height: 44px;
  display: flex;
  gap: 16px;
  align-items: center;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
}
/* The bar stays the same from the first screen to the last, wide or not: the logo or the way back, and the way to
 * skip, each have a column of their own, there or not. */
.welcome > header {
  width: min(100% - 32px, 796px);
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) 72px;
}
.lead {
  justify-self: start;
}
.skip {
  grid-column: 3;
  justify-self: end;
}
header button {
  display: grid;
  place-items: center;
  min-width: 42px;
  min-height: 44px;
}
header :where(button:hover) {
  color: var(--ink);
}
.track {
  grid-column: 2;
  height: 6px;
  flex: 1;
  border-radius: 6px;
  background: color-mix(in srgb, var(--ink) 10%, transparent);
  overflow: hidden;
}
.track div {
  background: var(--red);
  height: 100%;
  border-radius: 6px;
  transition: width 0.25s;
}
section,
.wide :deep(h1) {
  margin-top: 42px;
}
.narrow {
  max-width: 560px;
}
.welcome :deep(h1),
h2 {
  font-weight: 700;
  text-wrap: balance;
  line-height: 1.3;
  font-size: 30px;
}
h2 {
  font-size: 20px;
  margin-top: 25px;
}
p,
small,
.scale {
  color: var(--ink-muted);
  line-height: 1.45;
}
p {
  margin-top: 6px;
  text-wrap: balance;
}
small {
  font-weight: 400;
  font-size: 14px;
  display: block;
}
.ratio {
  font-size: 15px;
}
.reviews {
  min-height: 44px;
  font-size: 14px;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 4px;
}
.positive {
  color: var(--green);
}
.levels {
  margin-top: 26px;
  display: grid;
  gap: 10px;
}
.levels > * {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 20px;
  text-align: start;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 11px;
  font-weight: 600;
  min-height: 72px;
}
.levels .import {
  margin-top: 16px;
  border-style: dashed;
  background: transparent;
  gap: 16px;
}
.import-caption {
  flex: 1;
}
.levels .app {
  gap: 16px;
  padding-inline-start: 14px;
}
.levels img {
  flex-shrink: 0;
  border-radius: 24%;
  box-shadow: 0 0 0 1px var(--line);
}
.apps {
  display: grid;
  grid-template-columns: auto auto;
  gap: 5px;
}
.levels .positive {
  font-size: 13px;
  font-weight: 400;
  flex-shrink: 0;
}
.levels > *:hover,
.scenes :where(button:hover) {
  border-color: var(--red);
}
.quiz {
  margin-top: 18px;
}
article,
.scenes button {
  border-radius: 16px;
  overflow: hidden;
  background: var(--panel);
  border: 1px solid var(--line);
}
article {
  margin-top: 18px;
}
.still {
  display: block;
  position: relative;
  aspect-ratio: 16/9;
  background: #191919;
}
.still img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.play {
  display: grid;
  place-items: center;
  position: absolute;
  bottom: 12px;
  left: 12px;
  border-radius: 50%;
  width: 44px;
  height: 44px;
  background: #111b;
  color: white;
}
.playing {
  display: block;
  height: 4px;
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--red);
  transform-origin: left;
  animation: listen 2.4s linear both;
}
@keyframes listen {
  from {
    transform: scaleX(0);
  }
}
.body {
  padding: 18px 20px 20px;
}
.sentence {
  font-weight: 600;
  font-size: 29px;
  text-wrap: balance;
}
.sentence strong {
  color: var(--red);
}
.meaning {
  display: grid;
  align-content: center;
  font-size: 18px;
  min-height: 72px;
  padding-block: 10px;
  gap: 2px;
}
.actions {
  display: flex;
  gap: 10px;
}
.actions button,
.primary {
  display: grid;
  place-items: center;
  min-height: 50px;
  border-radius: 12px;
  padding: 8px;
  font-weight: 700;
  flex: 1;
}
.primary {
  width: 100%;
  background: var(--red);
  color: white;
}
.actions :where(button:not(.primary)) {
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  border: 1px solid var(--line);
}
.actions .yes {
  color: light-dark(#21563a, #e6f5eb);
  background: color-mix(in srgb, #3f9765 20%, transparent);
  border-color: #3f7656;
}
.primary:hover,
.actions :where(button:hover) {
  filter: brightness(1.13);
}
button:disabled {
  opacity: 0.6;
  cursor: wait;
}
.chart,
.scale {
  width: min(100%, 300px);
  margin-inline: auto;
  display: flex;
  gap: 6px;
}
.chart {
  margin-top: 18px;
  height: 72px;
}
.chart div {
  flex: 1;
  display: flex;
  align-items: end;
  background: color-mix(in srgb, var(--ink) 12%, transparent);
  border-radius: 4px;
}
.chart span {
  width: 100%;
  border-radius: 4px;
  background: #6fb489;
  transition: height 0.3s;
}
.scale {
  font-size: 12px;
  justify-content: space-between;
  margin-block: 6px 15px;
}
.scenes {
  margin-top: 14px;
  display: grid;
  gap: 14px;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.scenes button {
  text-align: start;
  display: flex;
  flex-direction: column;
}
.scenes .still {
  width: 100%;
}
.line {
  display: grid;
  gap: 3px;
  font-size: 19px;
  padding: 12px 16px 16px;
}
footer {
  position: sticky;
  bottom: 0;
  background: var(--background);
  border-top: 1px solid var(--line);
  padding: 12px 16px max(12px, env(safe-area-inset-bottom));
  z-index: 2;
}
footer .finish {
  max-width: 360px;
  margin: auto;
}
footer .leave,
section > .leave {
  display: block;
  margin: 8px auto 0;
  padding: 6px 12px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
}
footer .leave:hover,
section > .leave:hover {
  color: var(--ink);
}
@media (max-width: 719px) {
  section,
  .wide :deep(h1) {
    margin-top: 22px;
  }
  .quiz {
    margin-top: 15px;
  }
  .welcome :deep(h1) {
    font-size: 25px;
  }
  .sentence {
    font-size: 24px;
  }
  .body {
    padding: 16px;
  }
  .scenes {
    grid-template-columns: 1fr;
  }
  .scenes button {
    flex-direction: row;
    align-items: center;
  }
  .scenes .still {
    width: min(38%, 134px);
    flex-shrink: 0;
    align-self: stretch;
  }
  .scenes .play {
    left: 50%;
    bottom: 50%;
    transform: translate(-50%, 50%);
  }
  .line {
    padding: 8px 14px;
    font-size: 16px;
  }
}
@media (max-width: 360px) {
  .levels > * {
    padding-inline: 12px;
  }
  .levels .positive {
    flex-shrink: 1;
  }
}
</style>

<style>
/* A long screen brings the scroll bar and a short one takes it away; keeping its room, nothing moves sideways. */
html:has(.welcome) {
  scrollbar-gutter: stable;
}
</style>
