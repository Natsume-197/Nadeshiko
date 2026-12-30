<script setup lang="ts">
import type { Welcome, WelcomeWord } from '@brigadasos/nadeshiko-shared/welcomeApi';
import {
  mdiArrowRight,
  mdiBookCheckOutline,
  mdiBookOpenVariantOutline,
  mdiChartDonut,
  mdiFolderMultipleOutline,
  mdiGauge,
  mdiHeartPulse,
  mdiIdeogramCjkVariant,
  mdiMagnify,
  mdiPlay,
  mdiPlaylistCheck,
  mdiRobotOutline,
  mdiSync,
  mdiMovieOpenPlusOutline,
  mdiTrayArrowDown,
} from '@mdi/js';
import { useMediaQuery } from '@vueuse/core';
import { DISCORD_BOT_INSTALL_URL } from '#shared/utils/socialLinks';
import { inFigures } from '~/utils/welcome';

/** What can be done here: the first things with a demo that goes on by itself until it is touched, and nothing in it is
 * saved; the others in a list. */
const props = defineProps<{
  pool?: Welcome;
  missed: WelcomeWord[];
  zero: boolean;
  /** The words that count as known. */
  known: number;
  busy: boolean;
}>();
const emit = defineEmits<{ open: [feature: string, path: string]; play: [audio: string] }>();
const { t, locale } = useI18n();
const { prefersReducedMotion } = useMotionPreference();
const { mediaName } = useMediaName();
const { ideas, percentOf, load: loadShows } = useShowIdeas();
const format = (number: number) => inFigures(number, locale.value);

/** Each with how long it stays still. */
const features = [
  ['study', '/study', 2700],
  ['search', '/search', 3300],
  ['media', '/media', 3600],
  ['reader', '/reader', 2900],
] as const;
type Feature = (typeof features)[number][0];
/** The text of each, with the name and the icon that it has in the rest of the site. */
const others = computed(
  () =>
    [
      [
        'sentences',
        [
          // Without words to compare with, first they say which ones they know.
          [
            'atLevel',
            'comprehensionFilter.title',
            props.known ? '/search' : '/tools/vocabulary?from=smart_search',
            mdiBookCheckOutline,
          ],
          ['collections', 'navbar.buttons.collections', '/tools/collections', mdiFolderMultipleOutline],
          ['fromDiscord', 'welcome.bot', DISCORD_BOT_INSTALL_URL, mdiRobotOutline],
        ],
      ],
      [
        'toStudy',
        [
          ['fromEasiest', 'welcome.byDifficulty', '/media?sort=EASIEST', mdiGauge],
          ['ahead', 'welcome.coverage', '/media?sort=COVERAGE', mdiChartDonut],
          ['myKanji', 'navbar.buttons.myKanji', '/kanji?view=progress', mdiIdeogramCjkVariant],
        ],
      ],
      [
        'otherApps',
        [
          ['anki', 'navbar.buttons.anki', '/tools/anki', mdiSync],
          ['cards', 'study.import.title', '/study/import', mdiTrayArrowDown],
          ['cardHealth', 'navbar.buttons.cardHealth', '/tools/card-health', mdiHeartPulse],
        ],
      ],
      [
        'yourWay',
        [
          ['watched', 'welcome.animeList', '/user/connections', mdiPlaylistCheck],
          ['requests', 'navbar.buttons.requests', '/requests', mdiMovieOpenPlusOutline],
          ['dictionaries', 'navbar.buttons.dictionaries', '/tools/dictionaries', mdiBookOpenVariantOutline],
        ],
      ],
    ] as const,
);
const outside = (path: string) => path.startsWith('https:');
const positions = reactive<Record<Feature, number>>({
  study: 0,
  search: 0,
  media: 0,
  reader: 1,
});
const held = new Set<Feature>();
const timers: ReturnType<typeof setInterval>[] = [];
function pick(feature: Feature, position: number) {
  held.add(feature);
  positions[feature] = position;
}
onMounted(() => {
  void loadShows();
  for (const [key, , ms] of features) {
    timers.push(
      setInterval(() => {
        if (!held.has(key) && !document.hidden && !prefersReducedMotion()) positions[key]++;
      }, ms),
    );
  }
});
onBeforeUnmount(() => {
  for (const timer of timers) clearInterval(timer);
});

/** The words they missed, and the next ones for them if those are few. */
const deck = computed(() => {
  const words = [...(props.pool?.words ?? [])]
    .filter(({ id }) => !props.missed.some((word) => word.id === id))
    .sort((a, b) => a.rank - b.rank);
  const ahead = words.filter(({ rank }) => rank > props.known);
  return [...props.missed, ...ahead, ...words.reverse()].slice(0, 3);
});
const review = computed(() => deck.value[Math.floor((positions.study + 1) / 2) % (deck.value.length || 1)]);
const answered = computed(() => positions.study % 2 === 0);
const search = computed(() => props.pool?.searches[positions.search % (props.pool?.searches.length || 1)]);

const wide = useMediaQuery('(min-width: 720px)', { ssrWidth: 1024 });
const size = computed(() => (wide.value ? 6 : 3));
const shelves = computed(() => Math.min(3, Math.ceil(ideas.value.length / size.value)));
const shelf = computed(() => positions.media % (shelves.value || 1));
const covers = computed(() => ideas.value.slice(shelf.value * size.value, (shelf.value + 1) * size.value));
const percent = (show: Parameters<typeof percentOf>[0]) => (props.known ? percentOf(show) : null);

const book = [
  ['日曜日の朝、', '雨', 'あめ', 'rain'],
  ['がやんだ。\n駅前の', '喫茶店', 'きっさてん', 'cafe'],
  ['に入って、\n', '窓', 'まど', 'window'],
  ['のそばで本を開いた。\n「いい', '匂い', 'におい', 'smell'],
  ['だね」\n', '店長', 'てんちょう', 'manager'],
] as const;
const selected = computed(() => book[positions.reader % book.length] ?? book[0]);
function description(key: Feature) {
  if (key === 'study' && props.missed.length) return t('welcome.missed');
  if (key === 'study' && props.zero) return t('welcome.first');
  if (key === 'media') return t(props.zero && !props.known ? 'welcome.easiest' : 'welcome.titles');
  return t(`welcome.${key}`);
}
const name = (key: Feature) => t(key === 'search' ? 'common.search' : `navbar.buttons.${key}`);
</script>

<template>
  <div class="features">
    <article
      v-for="[key, path] in features"
      :key="key"
      :class="key"
      :aria-label="name(key)"
      @pointerdown="held.add(key)"
      @focusin="held.add(key)"
    >
      <button class="heading" type="button" :disabled="busy" @click="emit('open', key, path)">
        <span class="title">
          <span class="label">{{ name(key) }}</span>
          <span v-if="key === 'study'" class="start">{{ t('welcome.start') }}</span>
          <span class="arrow"><UiBaseIcon :path="mdiArrowRight" size="16" /></span>
        </span>
        <span class="about">
          {{ description(key) }}
          <span v-if="key === 'study' && missed.length" lang="ja" class="words">{{
            missed
              .slice(0, 3)
              .map(({ word }) => word)
              .join('、')
          }}</span>
        </span>
      </button>
      <div class="demo">
        <template v-if="key === 'study' && review">
          <button
            v-if="answered"
            :key="review.id"
            type="button"
            class="face open"
            :aria-label="t('welcome.listen')"
            @click="emit('play', review.scene.audio)"
          >
            <img :src="review.scene.image" alt="" class="swap" />
            <span class="swap">
              <span
                ><b lang="ja">{{ review.word }}</b> <small lang="ja">{{ review.reading }}</small></span
              >
              <strong>{{ review.meaning }}</strong>
              <span lang="ja" class="line-clamp-2"
                >{{ review.scene.before }}<em>{{ review.scene.said }}</em
                >{{ review.scene.after }}</span
              >
              <small class="line-clamp-2">{{ review.scene.translation }}</small>
            </span>
          </button>
          <div v-else :key="`${review.id}?`" class="face asked">
            <span class="new">{{ t('study.review.newWord') }}</span>
            <b lang="ja" class="swap">{{ review.word }}</b>
          </div>
          <div class="grades">
            <template v-if="answered">
              <button type="button" class="failed" @click="pick(key, positions.study + 1)">
                {{ t('study.review.failed') }}<small>{{ t('welcome.minutes') }}</small>
              </button>
              <button type="button" class="knew" @click="pick(key, positions.study + 1)">
                {{ t('study.review.knew') }}<small>{{ t('welcome.days') }}</small>
              </button>
            </template>
            <button
              v-else
              type="button"
              @click="
                emit('play', review.scene.audio);
                pick(key, positions.study + 1);
              "
            >
              {{ t('study.review.showAnswer') }}
            </button>
          </div>
        </template>
        <template v-else-if="key === 'search' && search">
          <div class="face box">
            <UiBaseIcon :path="mdiMagnify" size="17" class="shrink-0 text-ink-muted" />
            <b lang="ja">{{ search.word }}</b>
            <button
              v-for="(example, i) in pool?.searches"
              v-show="example.word !== search.word"
              :key="example.word"
              type="button"
              :aria-label="`${t('common.search')} ${example.word}`"
              @click="pick(key, i)"
            >
              <span lang="ja" class="pill">{{ example.word }}</span>
            </button>
          </div>
          <div :key="search.word" class="face entry swap">
            <span
              ><b lang="ja">{{ search.word }}</b> <small lang="ja">{{ search.reading }}</small></span
            >
            <strong lang="en">{{ search.meaning }}</strong>
          </div>
          <button
            v-for="scene in search.scenes"
            :key="scene.id"
            type="button"
            class="face found swap"
            @click="emit('play', scene.audio)"
          >
            <span class="thumbnail"
              ><img :src="scene.image" alt="" /><span><UiBaseIcon :path="mdiPlay" size="16" /></span
            ></span>
            <span class="min-w-0 flex-1">
              <span class="truncate block text-sm" lang="ja"
                >{{ scene.before }}<em>{{ scene.said }}</em
                >{{ scene.after }}</span
              >
              <small class="block truncate">{{ scene.translation }}</small>
            </span>
          </button>
        </template>
        <template v-else-if="key === 'media' && covers.length">
          <b v-if="known" class="text-ink-muted">{{ t('welcome.with', { count: format(known) }) }}</b>
          <div class="covers">
            <div v-for="show in covers" :key="show.publicId" class="min-w-0 swap">
              <img :src="show.coverUrl ?? ''" alt="" :class="{ short: known }" />
              <span class="line-clamp-2">{{ mediaName(show) }}</span>
              <div v-if="percent(show) !== null" class="percent">
                <span><i :style="{ width: `${percent(show)}%` }"></i></span>
                <b>{{ Math.round(percent(show) ?? 0) }}%</b>
              </div>
            </div>
          </div>
          <div class="dots">
            <button
              v-for="n in shelves"
              :key="n"
              type="button"
              :aria-label="`${name(key)} ${n}`"
              :aria-pressed="shelf === n - 1"
              @click="pick(key, n - 1)"
            >
              <span></span>
            </button>
          </div>
        </template>
        <template v-else-if="key === 'reader'">
          <div class="book" lang="ja">
            <template v-for="([text, word], i) in book" :key="word"
              >{{ text
              }}<button type="button" :aria-pressed="selected[1] === word" @click="pick(key, i)">{{
                word
              }}</button></template
            >が笑った。
          </div>
          <div :key="selected[1]" class="definition swap">
            <small lang="ja">{{ selected[2] }}</small
            ><b lang="ja">{{ selected[1] }}</b
            >{{ t('welcome.' + selected[3]) }}
          </div>
        </template>
        <div v-else class="waiting" aria-hidden="true"><i></i><i></i><i></i></div>
      </div>
    </article>
  </div>
  <div class="others">
    <section v-for="[group, items] in others" :key="group">
      <h2>{{ t(`welcome.${group}`) }}</h2>
      <component
        :is="outside(path) ? 'a' : 'button'"
        v-for="[key, label, path, icon] in items"
        :key="key"
        class="row"
        v-bind="outside(path) ? { href: path, target: '_blank', rel: 'noopener noreferrer' } : { type: 'button', disabled: busy }"
        @click="emit('open', key, path)"
      >
        <UiBaseIcon :path="icon" size="24" />
        <span>
          <b>{{ t(label) }}</b>
          <small>{{ t(`welcome.${key}`) }}</small>
        </span>
      </component>
    </section>
  </div>
</template>

<style scoped>
.features,
.others {
  display: grid;
  gap: 20px;
  --quiet: color-mix(in srgb, var(--ink) 7%, transparent);
}
.features {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  /* On a tablet, the reader goes up beside the search. */
  grid-auto-flow: dense;
  margin-block: 28px 20px;
  text-align: start;
  --shadow: 0 1px 2px #00000014, 0 8px 24px -12px #00000040;
}
article {
  min-width: 0;
  padding: 24px;
  background: var(--card-background);
  border-radius: 24px;
  display: flex;
  flex-direction: column;
}
.study,
.media {
  grid-column: span 2;
}
.heading {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 20px;
  padding-inline: 4px;
  border-radius: 10px;
  text-align: start;
}
.title {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
}
.label {
  flex: 1;
  min-width: 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 28px;
}
.start {
  font-size: 13px;
  font-weight: 700;
}
.start,
em {
  color: var(--accent-soft);
  font-style: normal;
}
.arrow {
  border-radius: 50%;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  background: var(--surface-lift);
}
.study .arrow,
.heading:hover .arrow {
  background: var(--accent);
  color: white;
}
.about {
  color: var(--ink-muted);
  font-size: 15px;
  line-height: 1.5;
  text-wrap: balance;
}
.words {
  color: var(--ink);
  white-space: nowrap;
}
.demo {
  border-radius: 18px;
  background: var(--background);
  height: 256px;
  margin-top: auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  padding: 14px 16px;
  font-size: 13px;
  position: relative;
  overflow: hidden;
}
.face {
  background: var(--card-background);
  border-radius: 14px;
  box-shadow: var(--shadow);
  text-align: start;
}
.pill {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 99px;
  background: var(--quiet);
  color: var(--ink-muted);
  font-weight: 600;
}
small {
  font-size: 12px;
  color: var(--ink-muted);
}
img {
  object-fit: cover;
}
@media (prefers-reduced-motion: no-preference) {
  .swap {
    animation: arrive 0.45s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .percent i {
    transition: width 0.7s cubic-bezier(0.22, 1, 0.36, 1);
  }
}
@keyframes arrive {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}

.open,
.asked {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
}
.open img {
  width: 52%;
  height: 100%;
  flex: none;
}
.open > span {
  min-width: 0;
  padding: 0 20px;
  align-self: center;
  display: grid;
  gap: 5px;
  font-size: 15px;
  line-height: 1.45;
}
.open b {
  font-size: 30px;
  line-height: 1.2;
}
.open small {
  font-size: 13px;
}
.asked {
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
}
.asked b {
  font-size: 54px;
  line-height: 1.2;
}
.new {
  padding: 3px 11px;
  border-radius: 99px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: var(--accent-soft);
  font-size: 12px;
  font-weight: 600;
}
.grades {
  display: flex;
  gap: 10px;
}
.grades button {
  flex: 1;
  height: 44px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--card-background);
  font-size: 14px;
  line-height: 1.25;
  font-weight: 700;
}
.grades small {
  display: block;
  font-size: 11px;
  font-weight: 400;
}
.grades .failed {
  background: #a6575738;
  color: light-dark(#8e3635, #fae6e6);
  border-color: #873f3f;
}
.grades .knew {
  background: #517e6557;
  color: light-dark(#21563a, #cdeed9);
  border-color: #3f7656;
}

.search .demo {
  gap: 6px;
}
.box {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 44px;
  margin-bottom: 2px;
  padding: 0 5px 0 12px;
}
.box b {
  flex: 1;
  margin-inline-start: 4px;
  font-size: 16px;
}
.box button {
  height: 44px;
}
.box .pill {
  padding: 3px 10px;
}
.entry {
  display: grid;
  padding: 5px 14px 7px;
}
.entry b {
  font-size: 20px;
}
.entry small {
  color: var(--ink-muted);
}
.found {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px;
}
.thumbnail {
  position: relative;
  flex: none;
  width: 78px;
  height: 44px;
  border-radius: 9px;
  overflow: hidden;
}
.thumbnail img {
  width: 100%;
  height: 100%;
}
.thumbnail > span {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #000a;
  color: white;
}

.media .demo {
  justify-content: space-between;
  gap: 6px;
  padding-bottom: 2px;
}
.covers {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;
  font-size: 12px;
  line-height: 15px;
}
.covers img {
  width: 100%;
  height: 128px;
  border-radius: 10px;
  margin-bottom: 7px;
}
.covers .short {
  height: 104px;
}
.covers .line-clamp-2 {
  height: 30px;
}
.percent {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
}
.percent span {
  flex: 1;
  height: 5px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--ink) 14%, transparent);
  overflow: hidden;
}
.percent i {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: light-dark(#4b9a75, #84c9a8);
}
.dots {
  display: flex;
  justify-content: center;
}
.dots button {
  display: grid;
  place-items: center;
  min-width: 30px;
  height: 36px;
}
.dots span {
  width: 7px;
  height: 7px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--ink) 30%, transparent);
}
.dots [aria-pressed='true'] span {
  width: 18px;
  background: var(--ink);
}

.reader .demo {
  background: #f7f6eb;
  color: #2b2a26;
}
.book {
  position: absolute;
  inset-block: 20px;
  right: 16px;
  writing-mode: vertical-rl;
  white-space: pre;
  /* Named, because a browser may take a Chinese serif for these words, and some of those pile them up. */
  font-family:
    'Noto Serif JP', 'Noto Serif CJK JP', 'Hiragino Mincho ProN', 'Yu Mincho', 'MS PMincho', 'Noto Sans JP',
    'Noto Sans CJK JP', serif;
  font-size: 17px;
  line-height: 34px;
}
.book button {
  background: #e9e6d3;
  border-radius: 5px;
  padding-block: 2px;
  line-height: 21px;
  writing-mode: vertical-rl;
}
.book [aria-pressed='true'] {
  background: #f5b3ab;
}
.definition {
  position: absolute;
  bottom: 14px;
  left: 14px;
  min-width: 96px;
  background: white;
  box-shadow:
    0 0 0 1px #2b2a2614,
    0 10px 24px -10px #2b2a2673;
  border-radius: 12px;
  padding: 9px 14px 10px;
  font-size: 14px;
  line-height: 1.35;
}
.definition small {
  display: block;
  font-size: 11px;
  color: #6a675e;
}
.definition b {
  display: block;
  font-size: 20px;
}

.waiting i {
  display: block;
  height: 9px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--ink) 12%, transparent);
}
.waiting {
  display: grid;
  gap: 14px;
}
.waiting i:last-child {
  width: 60%;
}

.others {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-bottom: 28px;
  text-align: start;
}
section {
  padding: 20px 12px 12px;
  background: var(--card-background);
  border-radius: 24px;
}
h2 {
  padding-inline: 16px;
  margin-bottom: 6px;
  color: var(--ink-muted);
  font-size: 15px;
  font-weight: 600;
}
.row {
  display: flex;
  gap: 16px;
  width: 100%;
  padding: 10px 16px;
  border-radius: 14px;
  text-align: start;
}
.row:hover {
  background: var(--quiet);
}
.row > :first-child {
  flex: none;
  margin-top: 2px;
  color: var(--accent-soft);
}
.row b {
  display: block;
  font-size: 18px;
  line-height: 28px;
}
.row small {
  display: block;
  font-size: 15px;
  line-height: 1.45;
  text-wrap: balance;
}

@media (max-width: 999px) {
  .features {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 719px) {
  .features,
  .others {
    grid-template-columns: 1fr;
    gap: 16px;
  }
  .features {
    margin-bottom: 16px;
  }
  .study,
  .media {
    grid-column: auto;
  }
  .covers {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .study .demo {
    height: 364px;
  }
  .open {
    flex-direction: column;
  }
  .open img {
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 9;
    flex-shrink: 1;
    min-height: 0;
  }
  .open > span {
    align-self: stretch;
    padding: 10px 16px;
    gap: 1px;
    flex: none;
  }
  .open b {
    font-size: 25px;
  }
}
@media (max-width: 370px) {
  article {
    padding: 16px;
  }
  .demo {
    padding-inline: 12px;
  }
}
</style>
