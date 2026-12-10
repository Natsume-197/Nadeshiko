<script setup lang="ts">
import { mdiCheck, mdiChevronDown, mdiChevronLeft, mdiChevronRight, mdiShareVariantOutline } from '@mdi/js';
import {
  buildGrammarLevelPath,
  buildGrammarPath,
  type GrammarLesson,
  type GrammarLinkedPoint,
  sentenceResult,
} from '~/utils/grammar';
import type { SearchResponse, SearchResult } from '~/types/search';

/**
 * A grammar lesson (task 57), our own take on the lesson sites (JLPTMatome, Bunpro). A compact header card, a
 * two-column body (what it means, usage notes and nearby points on the left; structure and details sticky on the
 * right) and the scenes at the bottom, drawn by the search's own sentence container. The lesson text comes from the
 * point's YAML (English for now) and every sentence is one the point's rule matched, chosen by the backend. Its
 * address is the point's Japanese name (`/grammar/です`); `pages/grammar/[slug].vue` hands it over.
 */
const props = defineProps<{ name: string }>();

const { t } = useI18n();
const localePath = useLocalePath();
const { url: siteUrl } = useSiteConfig();
const { formatNumber } = useFormat();

const { data: lesson, error } = await useAsyncData(
  () => `grammar-${props.name}`,
  () => $fetch<GrammarLesson>(`/api/grammar/${encodeURIComponent(props.name)}`),
  { server: true, lazy: false },
);
// A backend outage is a 503, not a 404: a crawler must not drop the lesson for it.
if (!lesson.value) {
  const unavailable = error.value && error.value.statusCode !== 404;
  throw createError(
    unavailable
      ? { statusCode: 503, statusMessage: 'Grammar temporarily unavailable' }
      : { statusCode: 404, statusMessage: 'Grammar point not found' },
  );
}

const text = computed(() => lesson.value!.text);
const position = computed(() => `${lesson.value!.order}/${lesson.value!.unit.size}`);
const pointPath = (name: string) => localePath(buildGrammarPath(name));

// Sentences: the backend sends each with the span the rule matched; the search's components draw them.
const asResult = (sentence: GrammarLesson['scenes'][number]): SearchResult => sentenceResult(sentence, lesson.value!.media);
const examplesFor = (prefix: string) =>
  (lesson.value?.examples ?? []).filter((e) => e.slot.startsWith(prefix)).map(asResult);

// Structure: standard or formal formulas.
const formal = ref(false);
const structureRows = computed(() => (formal.value ? text.value.structure.formal : text.value.structure.standard));

// Usage: the first block with its sentences, the others as notes.
const meaningBlock = computed(() => {
  const block = text.value.usage[0];
  return block ? { ...block, sentences: examplesFor('usage.0.') } : null;
});
const noteBlocks = computed(() => text.value.usage.slice(1));
const scenes = computed<SearchResponse>(() => ({ results: (lesson.value?.scenes ?? []).map(asResult) }));

const details = computed(() => [
  { label: t('grammar.category'), value: text.value.details.category },
  { label: t('grammar.attachesTo'), value: text.value.details.attachesTo },
  { label: t('grammar.register'), value: text.value.details.register },
]);

// Audio for the sentences inside the first block.
const playing = ref<string | null>(null);
let audio: HTMLAudioElement | null = null;
const stopAudio = () => {
  audio?.pause();
  audio = null;
  playing.value = null;
};
const play = (result: SearchResult) => {
  if (playing.value === result.segment.publicId) return stopAudio();
  stopAudio();
  const url = result.segment.urls?.audioUrl;
  if (!url) return;
  const id = result.segment.publicId;
  audio = new Audio(url);
  playing.value = id;
  audio.addEventListener('ended', () => {
    if (playing.value === id) playing.value = null;
  });
  void audio
    .play()
    .then(() => {
      usePostHog()?.capture('grammar_lesson_example_played', {
        slug: lesson.value?.slug ?? null,
        level: lesson.value?.level ?? null,
      });
    })
    .catch(() => {
      playing.value = null;
    });
};
onBeforeUnmount(stopAudio);

// Nearby points: each opens to say how it differs; those with a lesson link to it.
const open = ref(new Set<string>());
const toggleOpen = (point: GrammarLinkedPoint) => {
  const next = new Set(open.value);
  if (next.has(point.slug)) next.delete(point.slug);
  else next.add(point.slug);
  open.value = next;
};
const hasLesson = (point: GrammarLinkedPoint): point is GrammarLinkedPoint & { name: string } =>
  point.name !== null && (lesson.value?.existing.includes(point.slug) ?? false);
const nearby = computed(() =>
  [
    { label: t('grammar.synonyms'), points: text.value.synonyms },
    { label: t('grammar.related'), points: text.value.related },
  ].filter((group) => group.points.length > 0),
);

// Share: copy the page's address.
const copied = ref(false);
const share = async () => {
  try {
    await navigator.clipboard.writeText(window.location.href);
    copied.value = true;
    usePostHog()?.capture('grammar_lesson_shared', {
      slug: lesson.value?.slug ?? null,
      level: lesson.value?.level ?? null,
    });
    setTimeout(() => (copied.value = false), 1800);
  } catch {
    // Clipboard refused: nothing to do.
  }
};

// The compact bar shows once the header has scrolled away.
const headRef = ref<HTMLElement | null>(null);
const headGone = ref(false);
let headObserver: IntersectionObserver | null = null;
onMounted(() => {
  if (headRef.value) {
    headObserver = new IntersectionObserver(([entry]) => {
      headGone.value = !entry?.isIntersecting;
    });
    headObserver.observe(headRef.value);
  }
});
onBeforeUnmount(() => headObserver?.disconnect());

/** Splits `{…}` marks out of a paragraph: the grammar named in the text, drawn in the accent. */
const marked = (paragraph: string) =>
  paragraph
    .split(/(\{[^}]+\})/)
    .filter(Boolean)
    .map((piece) => (piece.startsWith('{') ? { t: piece.slice(1, -1), mark: true } : { t: piece, mark: false }));

const title = computed(() =>
  t('seo.grammarLesson.title', {
    pattern: lesson.value!.pattern,
    meaning: text.value.meaning,
    level: lesson.value!.level,
  }),
);
const description = computed(
  () => `${lesson.value!.pattern} (JLPT ${lesson.value!.level}): ${text.value.meaning}. ${text.value.summary}`,
);
useSeoMeta({
  title: () => title.value,
  description: () => description.value,
  ogTitle: () => title.value,
  ogDescription: () => description.value,
});
const levelUrl = computed(() =>
  localePath(buildGrammarLevelPath(lesson.value!.level)),
);
// The lesson as a free learning resource at its JLPT level; the text is English for now, its sentences Japanese.
useSchemaOrg(
  computed(() => [
    defineWebPage(),
    {
      '@type': 'LearningResource',
      name: `${lesson.value!.pattern}: ${text.value.meaning}`,
      description: text.value.summary,
      // The English page: the lesson text is English for now, so every language's copy points to it (canonical.ts).
      url: new URL(localePath(buildGrammarPath(lesson.value!.name), 'en'), siteUrl).href,
      inLanguage: ['en', 'ja'],
      learningResourceType: 'Lesson',
      educationalLevel: `JLPT ${lesson.value!.level}`,
      teaches: `${lesson.value!.pattern}: ${text.value.meaning}`,
      isAccessibleForFree: true,
    },
    defineBreadcrumb({
      itemListElement: [
        { name: t('navbar.buttons.home'), item: localePath('/') },
        { name: t('navbar.menu.learn'), item: localePath('/learn') },
        { name: `${t('grammar.title')} ${lesson.value!.level}`, item: levelUrl.value },
        { name: lesson.value!.pattern, item: pointPath(lesson.value!.name) },
      ],
    }),
  ]),
);
</script>

<template>
  <article v-if="lesson" class="lesson">
    <!-- Compact hero card matching the surface language of the cards below. -->
    <div class="nd-page-narrow lesson-head-wrap">
      <header ref="headRef" class="lesson-head">
        <div class="lesson-head__left">
          <div class="lesson-head__title-row">
            <h1 class="lesson-head__pattern" lang="ja">{{ lesson.pattern }}</h1>
            <span class="lesson-head__level">{{ lesson.level }}</span>
          </div>
          <p class="lesson-head__meaning">
            <strong>{{ text.meaning }}</strong>
            <span class="lesson-head__sep" aria-hidden="true">·</span>
            <span class="lesson-head__summary">{{ text.summary }}</span>
          </p>
        </div>

        <div class="lesson-head__right">
          <NuxtLink :to="levelUrl" class="lesson-head__crumb">
            {{ t('grammar.title') }} · {{ t('grammar.unit', { number: lesson.unit.number }) }} · {{ position }}
          </NuxtLink>
          <div class="lesson-head__actions">
            <button
              type="button"
              class="lesson-head__btn"
              :aria-label="t('grammar.share')"
              :title="copied ? t('grammar.copied') : t('grammar.share')"
              @click="share"
            >
              <UiBaseIcon :path="copied ? mdiCheck : mdiShareVariantOutline" :size="16" />
            </button>
            <div class="lesson-head__nav">
              <NuxtLink v-if="lesson.previous" :to="pointPath(lesson.previous.name)" class="lesson-icon" :title="lesson.previous.pattern" :aria-label="t('grammar.previous')">
                <UiBaseIcon :path="mdiChevronLeft" :size="18" />
              </NuxtLink>
              <span v-else class="lesson-icon is-disabled" aria-hidden="true"><UiBaseIcon :path="mdiChevronLeft" :size="18" /></span>
              <NuxtLink v-if="lesson.next" :to="pointPath(lesson.next.name)" class="lesson-icon" :title="lesson.next.pattern" :aria-label="t('grammar.next')">
                <UiBaseIcon :path="mdiChevronRight" :size="18" />
              </NuxtLink>
              <span v-else class="lesson-icon is-disabled" aria-hidden="true"><UiBaseIcon :path="mdiChevronRight" :size="18" /></span>
            </div>
          </div>
        </div>
      </header>
    </div>

    <!-- Compact sticky bar once the header scrolls away. -->
    <div class="lesson-bar" :class="{ 'is-shown': headGone }" :aria-hidden="!headGone">
      <div class="nd-page-narrow lesson-bar__inner">
        <p class="lesson-bar__point">
          <span lang="ja" class="lesson-bar__pattern">{{ lesson.pattern }}</span>
          <span class="lesson-bar__meaning">{{ text.meaning }}</span>
        </p>
        <div class="lesson-bar__actions">
          <button type="button" class="lesson-icon" :aria-label="t('grammar.share')" :tabindex="headGone ? 0 : -1" @click="share">
            <UiBaseIcon :path="copied ? mdiCheck : mdiShareVariantOutline" :size="17" />
          </button>
          <NuxtLink v-if="lesson.previous" :to="pointPath(lesson.previous.name)" class="lesson-icon is-accent" :title="lesson.previous.pattern" :tabindex="headGone ? 0 : -1">
            <UiBaseIcon :path="mdiChevronLeft" :size="20" />
          </NuxtLink>
          <NuxtLink v-if="lesson.next" :to="pointPath(lesson.next.name)" class="lesson-icon is-accent" :title="lesson.next.pattern" :tabindex="headGone ? 0 : -1">
            <UiBaseIcon :path="mdiChevronRight" :size="20" />
          </NuxtLink>
        </div>
      </div>
    </div>

    <!-- 2-column core: what it means, usage notes & nearby points on the left; structure & details sticky on the right. -->
    <div class="nd-page-narrow lesson-body">
      <div class="lesson-main">
        <section v-if="meaningBlock" id="usage" class="lesson-card">
          <h2 class="lesson-card__title">{{ meaningBlock.heading }}</h2>
          <p v-for="(paragraph, index) in meaningBlock.paragraphs" :key="index" class="lesson-prose">
            <template v-for="(piece, pieceIndex) in marked(paragraph)" :key="pieceIndex">
              <span v-if="piece.mark" class="lesson-mark" lang="ja">{{ piece.t }}</span>
              <template v-else>{{ piece.t }}</template>
            </template>
          </p>
          <GrammarSentence
            v-for="example in meaningBlock.sentences"
            :key="example.segment.publicId"
            :result="example"
            variant="quote"
            :playing="playing === example.segment.publicId"
            :episode-label="t('grammar.episode')"
            :play-label="t('grammar.play')"
            class="lesson-quote"
            @play="play(example)"
          />
        </section>

        <section v-for="block in noteBlocks" :key="block.heading" class="lesson-card">
          <h2 class="lesson-card__title">{{ block.heading }}</h2>
          <ul class="lesson-notes">
            <li v-for="(paragraph, index) in block.paragraphs" :key="index" class="lesson-prose">
              <template v-for="(piece, pieceIndex) in marked(paragraph)" :key="pieceIndex">
                <span v-if="piece.mark" class="lesson-mark" lang="ja">{{ piece.t }}</span>
                <template v-else>{{ piece.t }}</template>
              </template>
            </li>
          </ul>
        </section>

        <section v-if="nearby.length > 0" id="nearby" class="lesson-card">
          <h2 class="lesson-card__title">{{ t('grammar.nearby') }}</h2>
          <div v-for="group in nearby" :key="group.label" class="lesson-nearby">
            <h3 class="lesson-nearby__label">{{ group.label }}</h3>
            <ul class="lesson-nearby__list">
              <li v-for="point in group.points" :key="point.slug" class="lesson-point" :class="{ 'is-open': open.has(point.slug) }">
                <button type="button" class="lesson-point__head" :aria-expanded="open.has(point.slug)" @click="toggleOpen(point)">
                  <span class="lesson-point__pattern" lang="ja">{{ point.pattern }}</span>
                  <span class="lesson-point__meaning">{{ point.meaning }}</span>
                  <span class="lesson-point__level">{{ point.level }}</span>
                  <UiBaseIcon :path="mdiChevronDown" :size="18" class="lesson-point__chevron" />
                </button>
                <div v-show="open.has(point.slug)" class="lesson-point__diff">
                  <p>{{ point.difference }}</p>
                  <NuxtLink v-if="hasLesson(point)" :to="pointPath(point.name)" class="lesson-point__link">
                    {{ t('grammar.openLesson', { pattern: point.pattern }) }} →
                  </NuxtLink>
                </div>
              </li>
            </ul>
          </div>
        </section>

        <section v-if="scenes.results.length > 0" id="examples" class="lesson-card lesson-examples">
          <div class="lesson-card__head">
            <div class="lesson-examples__title-wrap">
              <h2 class="lesson-card__title">{{ t('grammar.inScenes') }}</h2>
              <span class="lesson-examples__count">{{ scenes.results.length }}</span>
            </div>
            <span class="lesson-examples__more">{{ t('grammar.sentences', { count: formatNumber(lesson.sentenceCount) }) }}</span>
          </div>
          <SearchSegmentContainer :search-data="scenes" :is-loading="false" hide-actions />
        </section>

        <nav class="lesson-pager" :aria-label="t('grammar.adjacent')">
          <NuxtLink v-if="lesson.previous" :to="pointPath(lesson.previous.name)" class="lesson-pager__item">
            <span class="lesson-pager__label">← {{ t('grammar.previous') }}</span>
            <span class="lesson-pager__pattern" lang="ja">{{ lesson.previous.pattern }}</span>
          </NuxtLink>
          <span v-else />
          <NuxtLink v-if="lesson.next" :to="pointPath(lesson.next.name)" class="lesson-pager__item is-next">
            <span class="lesson-pager__label">{{ t('grammar.next') }} →</span>
            <span class="lesson-pager__pattern" lang="ja">{{ lesson.next.pattern }}</span>
          </NuxtLink>
        </nav>
      </div>

      <aside class="lesson-aside">
        <section id="structure" class="lesson-card lesson-card--compact">
          <div class="lesson-card__head">
            <h2 class="lesson-card__title">{{ t('grammar.structure') }}</h2>
            <div v-if="text.structure.formal.length > 0" class="lesson-segmented">
              <button type="button" :aria-pressed="!formal" @click="formal = false">{{ t('grammar.standard') }}</button>
              <button type="button" :aria-pressed="formal" @click="formal = true">{{ t('grammar.formal') }}</button>
            </div>
          </div>
          <ol class="lesson-forms">
            <li v-for="row in structureRows" :key="row.attachesTo" class="lesson-form">
              <span class="lesson-form__tag">{{ row.attachesTo }}</span>
              <div class="lesson-formula" lang="ja">
                <template v-for="(part, partIndex) in row.form" :key="partIndex">
                  <span v-if="partIndex > 0" class="lesson-formula__plus" aria-hidden="true">+</span>
                  <span class="lesson-formula__chip" :class="part.g ? `is-${part.g}` : 'is-base'">{{ part.t }}</span>
                </template>
              </div>
            </li>
          </ol>
        </section>

        <section id="details" class="lesson-card lesson-card--compact">
          <h2 class="lesson-card__title">{{ t('grammar.details') }}</h2>
          <dl class="lesson-details">
            <div v-for="detail in details" :key="detail.label" class="lesson-details__item">
              <dt>{{ detail.label }}</dt>
              <dd>{{ detail.value }}</dd>
            </div>
          </dl>
        </section>
      </aside>
    </div>
  </article>
</template>

<style scoped>
.lesson {
  padding-bottom: 96px;

  /* The joint of the grammar (て/で + も), a calm warm amber against the coral core. */
  --lesson-link-tone: color-mix(in srgb, #e5a336 85%, var(--ink));
  /* Subtle nested surface inside cards. */
  --lesson-nested: color-mix(in srgb, var(--ink) 4%, transparent);
  --lesson-nested-hover: color-mix(in srgb, var(--ink) 7%, transparent);
}

/* Compact hero card matching the surface & border language of the cards below. */
.lesson-head-wrap {
  padding: 28px 16px 0;
}

.lesson-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px 24px;
  padding: 24px 28px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background:
    radial-gradient(circle at 0% 0%, color-mix(in srgb, var(--accent) 7%, transparent), transparent 45%),
    var(--surface);
  box-shadow: var(--shadow-card);
}

.lesson-head__left {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.lesson-head__title-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.lesson-head__pattern {
  font-size: 36px;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.025em;
  color: var(--accent);
}

.lesson-head__level {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  font-size: 12px;
  font-weight: 700;
  color: var(--accent);
}

.lesson-head__meaning {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink);
}

.lesson-head__meaning strong {
  font-weight: 600;
}

.lesson-head__sep {
  color: var(--ink-faint);
}

.lesson-head__summary {
  color: var(--ink-muted);
}

.lesson-head__right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  flex-shrink: 0;
}

.lesson-head__crumb {
  font-size: 12.5px;
  color: var(--ink-faint);
  font-variant-numeric: tabular-nums;
}

.lesson-head__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.lesson-head__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--background);
  color: var(--ink-muted);
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}

.lesson-head__btn:hover {
  background: var(--surface-hover);
  border-color: var(--line-strong, var(--line));
  color: var(--ink);
}

.lesson-head__nav {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--background);
}

/* Small icon buttons: share, and the arrows in the header & compact bar. */
.lesson-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-muted);
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.lesson-icon:hover {
  background: var(--lesson-nested-hover);
  color: var(--ink);
}

.lesson-icon.is-accent {
  color: var(--accent);
}

/* Compact sticky bar once the header has scrolled away. */
.lesson-bar {
  position: fixed;
  top: 0;
  right: 0;
  left: 0;
  z-index: 20;
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--line);
  opacity: 0;
  pointer-events: none;
  transform: translateY(-8px);
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.lesson-bar.is-shown {
  opacity: 1;
  pointer-events: auto;
  transform: none;
}

.lesson-bar__inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: 52px;
  padding: 0 16px;
}

.lesson-bar__point {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.lesson-bar__pattern {
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 17px;
  font-weight: 700;
  color: var(--accent);
}

.lesson-bar__meaning {
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lesson-bar__actions {
  display: flex;
  gap: 2px;
}

/* Main 2-column body: What it means, Usage notes, Nearby points & Examples on the left; How it is formed & Details sticky on the right. */
.lesson-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 22px;
  padding: 24px 16px 0;
}

.lesson-examples {
  display: flex;
  flex-direction: column;
}

.lesson-pager {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

@media (min-width: 768px) {
  .lesson-head-wrap,
  .lesson-bar__inner,
  .lesson-body {
    padding-inline: 0;
  }
}

@media (min-width: 960px) {
  .lesson-body {
    grid-template-columns: minmax(0, 1fr) 364px;
    gap: 28px;
    align-items: start;
  }
}

.lesson-main {
  display: flex;
  flex-direction: column;
  gap: 22px;
  min-width: 0;
}

.lesson-aside {
  display: flex;
  flex-direction: column;
  gap: 22px;
  min-width: 0;
}

@media (min-width: 960px) {
  .lesson-aside {
    position: sticky;
    top: 74px;
  }
}

/* Primary surface cards: calm border, crisp 12px corners, balanced breathing room. */
.lesson-card {
  scroll-margin-top: 74px;
  padding: 24px 28px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-card);
}

.lesson-card--compact {
  padding: 22px 24px;
}

.lesson-card__title {
  margin-bottom: 18px;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--ink);
}

.lesson-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 18px;
}

.lesson-card__head .lesson-card__title {
  margin-bottom: 0;
}

/* Standard / Formal segmented switch. */
.lesson-segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--background);
}

.lesson-segmented button {
  padding: 4px 11px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-muted);
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.lesson-segmented button:hover:not([aria-pressed='true']) {
  color: var(--ink);
}

.lesson-segmented button[aria-pressed='true'] {
  background: var(--accent);
  color: rgb(var(--on-accent));
}

/* Structure formula strips inside the right-hand How it is formed card. */
.lesson-forms {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.lesson-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--lesson-nested);
}

.lesson-form__tag {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--ink-faint);
}

.lesson-formula {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.lesson-formula__plus {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-faint);
}

.lesson-formula__chip {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 6px;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
}

.lesson-formula__chip.is-base {
  background: color-mix(in srgb, var(--ink) 8%, transparent);
  color: var(--ink);
  font-weight: 500;
}

.lesson-formula__chip.is-link {
  background: color-mix(in srgb, #e5a336 16%, transparent);
  color: var(--lesson-link-tone);
}

.lesson-formula__chip.is-core {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
}

/* Details card in the right column: crisp key-value list. */
.lesson-details {
  display: flex;
  flex-direction: column;
}

.lesson-details__item {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 0;
}

.lesson-details__item:first-child {
  padding-top: 0;
}

.lesson-details__item:last-child {
  padding-bottom: 0;
}

.lesson-details__item + .lesson-details__item {
  border-top: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
}

.lesson-details__item dt {
  flex-shrink: 0;
  font-size: 13px;
  color: var(--ink-faint);
}

.lesson-details__item dd {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
  text-align: right;
}

/* What it means & Usage notes cards. */
.lesson-prose {
  font-size: 15px;
  line-height: 1.68;
  color: var(--ink);
}

.lesson-prose + .lesson-prose {
  margin-top: 10px;
}

.lesson-notes {
  display: flex;
  flex-direction: column;
  gap: 15px;
  padding-left: 18px;
  list-style: disc;
}

.lesson-notes li::marker {
  color: var(--ink-muted);
}

/* Calm coral inline grammar highlight that never wraps mid-form. */
.lesson-mark {
  display: inline-block;
  white-space: nowrap;
  color: var(--accent);
  font-weight: 500;
}

.lesson-quote {
  margin-top: 22px;
}

/* Examples card inside the first column above the pager. */
.lesson-examples__title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.lesson-examples__count {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--background);
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.lesson-examples__more {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 13px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--background);
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
  text-decoration: none;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
}

.lesson-examples__more:hover {
  background: var(--surface-hover);
  border-color: var(--line-strong, var(--line));
  color: var(--accent);
}

/* Fit SearchSegmentContainer comfortably inside the Examples card with crisp row dividers. */
.lesson-examples :deep([id]) {
  margin-bottom: 0;
  padding-top: 18px;
  padding-bottom: 18px;
  border-radius: 0;
}

.lesson-examples :deep([id]:first-child) {
  padding-top: 6px;
}

.lesson-examples :deep([id]:last-child) {
  padding-bottom: 4px;
}

.lesson-examples :deep([id] + [id]) {
  border-top: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
}

@media (min-width: 960px) {
  .lesson-examples :deep([id] > .shrink-0) {
    width: 224px;
    height: auto;
    aspect-ratio: 16 / 9;
    align-self: flex-start;
    border-radius: 8px;
  }
}

/* Nearby points card with soft nested rows. */
.lesson-nearby + .lesson-nearby {
  margin-top: 22px;
}

.lesson-nearby__label {
  margin-bottom: 10px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ink-faint);
}

.lesson-nearby__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lesson-point {
  border-radius: 8px;
  background: var(--lesson-nested);
  transition: background-color 0.12s ease;
}

.lesson-point:hover,
.lesson-point.is-open {
  background: var(--lesson-nested-hover);
}

.lesson-point__head {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: baseline;
  gap: 12px;
  width: 100%;
  padding: 13px 16px;
  border: 0;
  background: none;
  text-align: left;
  cursor: pointer;
}

.lesson-point__pattern {
  font-size: 16.5px;
  font-weight: 600;
  color: var(--ink);
}

.lesson-point__meaning {
  font-size: 13.5px;
  color: var(--ink-muted);
}

.lesson-point__level {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-faint);
}

.lesson-point__chevron {
  align-self: center;
  color: var(--ink-faint);
  transition: transform 0.15s ease;
}

.lesson-point.is-open .lesson-point__chevron {
  transform: rotate(180deg);
}

.lesson-point__diff {
  padding: 0 16px 14px;
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--ink-muted);
}

/* Bottom adjacent grammar navigation. */
.lesson-pager__item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px 20px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--surface);
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.lesson-pager__item:hover {
  background: var(--surface-hover);
  border-color: var(--line-strong, var(--line));
}

.lesson-pager__item.is-next {
  text-align: right;
}

.lesson-pager__label {
  font-size: 12px;
  color: var(--ink-muted);
}

.lesson-pager__pattern {
  font-size: 16.5px;
  font-weight: 600;
  color: var(--ink);
}

@media (max-width: 640px) {
  .lesson-head {
    padding: 18px 16px;
  }

  .lesson-head__pattern {
    font-size: 30px;
  }

  .lesson-head__right {
    width: 100%;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }

  .lesson-card,
  .lesson-card--compact {
    padding: 18px 16px;
  }

  .lesson-point__head {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }

  .lesson-point__meaning {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .lesson-point__chevron {
    display: none;
  }
}

/* The first and last lessons of a level have no neighbour on one side. */
.lesson-icon.is-disabled {
  opacity: 0.35;
  pointer-events: none;
}

.lesson-point__link {
  display: inline-block;
  margin-top: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--accent);
}

.lesson-point__link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
