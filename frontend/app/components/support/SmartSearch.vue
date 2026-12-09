<script setup lang="ts">
/**
 * The i+N pitch on /supporters, right after the hero. It plays the feature the way a reader meets it: a search for
 * 勇気, the comprehension filter with its counts, then a press on i+1 that leaves only sentences where 勇気 is the one
 * word they do not know. It plays by itself once it scrolls into view and stops for good when the reader picks a
 * level (never with reduced motion). Sentences, frames and counts are real, for a reader who knows JLPT N5, N4 and
 * the 1.5k starter set; i+0 is left out because a word you are looking up is never one you already know.
 */
const { t } = useI18n();
const { prefersReducedMotion } = useMotionPreference();

const WORD = '勇気';
const TYPING = ['ゆ', 'ゆう', 'ゆうき', WORD];

type Level = 1 | 2 | 3;
type Filter = 'all' | Level;
type Part = { text: string; isNew?: boolean };
type Sentence = { parts: Part[]; show: string; level: Level };

const SENTENCES = {
  outstanding: { parts: [{ text: 'それはすごい' }, { text: '勇気', isNew: true }, { text: 'ですね' }], show: 'Death Note', level: 1 },
  confess: { parts: [{ text: '気持ちを伝える' }, { text: '勇気', isNew: true }, { text: 'なんてない' }], show: 'I Cannot Reach You', level: 1 },
  brave: { parts: [{ text: 'それにしても あなたは ' }, { text: '勇気', isNew: true }, { text: 'がありますね' }], show: 'Death Note', level: 1 },
  refuse: {
    parts: [{ text: '断る' }, { text: '勇気', isNew: true }, { text: 'があるなら ' }, { text: 'コミュ症', isNew: true }, { text: 'してない' }],
    show: 'Bocchi the Rock!',
    level: 2,
  },
  jumpIn: {
    parts: [{ text: 'お前が' }, { text: '勇気を出し', isNew: true }, { text: 'て ' }, { text: '飛び込んで', isNew: true }, { text: 'みるのだ!' }],
    show: 'Hi Score Girl: Extra Stage',
    level: 2,
  },
  concert: {
    parts: [{ text: 'まだライブも ' }, { text: 'ろくに', isNew: true }, { text: 'してないし ' }, { text: '勇気', isNew: true }, { text: 'が...' }],
    show: 'Bocchi the Rock!',
    level: 2,
  },
  blessing: {
    parts: [{ text: '知恵', isNew: true }, { text: 'と' }, { text: '勇気を持つ', isNew: true }, { text: '者に 神の' }, { text: '祝福', isNew: true }, { text: 'あれ' }],
    show: 'Spice and Wolf II',
    level: 3,
  },
} satisfies Record<string, Sentence>;
type SentenceId = keyof typeof SENTENCES;

/** What each filter lists, and how many sentences the real search finds there (the corpus has two on i+3). */
const FILTERS: { id: Filter; count: number; shown: SentenceId[] }[] = [
  { id: 'all', count: 13, shown: ['refuse', 'outstanding', 'blessing'] },
  { id: 1, count: 4, shown: ['outstanding', 'confess', 'brave'] },
  { id: 2, count: 7, shown: ['refuse', 'jumpIn', 'concert'] },
  { id: 3, count: 2, shown: ['blessing'] },
];

// The resting state is the finished search, so the page reads right before (and without) the animation.
const query = ref(WORD);
const typing = ref(false);
const filter = ref<Filter>('all');
const current = computed(() => FILTERS.find((f) => f.id === filter.value) ?? FILTERS[0]);
const shown = computed(() => (current.value?.shown ?? []).map((id) => ({ id, ...SENTENCES[id] })));
/** Bumped on every change of list, so the rows and their marks animate in again. */
const run = ref(0);

const card = ref<HTMLElement | null>(null);
const cursor = reactive({ visible: false, x: 0, y: 0, pressing: false });

function pick(next: Filter) {
  filter.value = next;
  run.value++;
}

const timers: ReturnType<typeof setTimeout>[] = [];
const later = (ms: number, step: () => void) => timers.push(setTimeout(step, ms));
function stop() {
  for (const timer of timers) clearTimeout(timer);
  timers.length = 0;
  cursor.visible = false;
  cursor.pressing = false;
  typing.value = false;
}

/**
 * Retype the word over the results already on screen, then move the pointer to i+1 and press it. The list is never
 * empty, so a reader who scrolls in at any moment sees sentences. Loops until the reader takes over.
 */
function play() {
  stop();
  if (filter.value !== 'all') pick('all');
  query.value = '';
  typing.value = true;
  for (const [i, text] of TYPING.entries()) later(250 + i * 200, () => (query.value = text));
  later(1100, () => (typing.value = false));
  later(2400, () => {
    const box = card.value?.getBoundingClientRect();
    const button = card.value?.querySelector('[data-testid="support-smart-search-level-1"]')?.getBoundingClientRect();
    if (!box || !button) return;
    cursor.x = button.left - box.left + button.width / 2 - 6;
    cursor.y = button.top - box.top + button.height / 2 - 4;
    cursor.visible = true;
  });
  later(3300, () => (cursor.pressing = true));
  later(3450, () => {
    cursor.pressing = false;
    pick(1);
  });
  later(4300, () => (cursor.visible = false));
  later(9500, play);
}

function choose(next: Filter) {
  stop();
  query.value = WORD;
  pick(next);
}

let observer: IntersectionObserver | null = null;
onMounted(() => {
  usePostHog()?.capture('smart_search_paywall_shown', { source: 'supporters' });
  if (prefersReducedMotion() || !card.value || typeof IntersectionObserver === 'undefined') return;
  observer = new IntersectionObserver(
    (entries) => {
      if (!entries[0]?.isIntersecting) return;
      observer?.disconnect();
      play();
    },
    { threshold: 0.3 },
  );
  observer.observe(card.value);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  stop();
});
</script>

<template>
  <section id="smart-search" class="supporters-band scroll-mt-16" data-testid="support-smart-search">
    <!-- biome-ignore lint/a11y/noHeaderScope: vue-i18n scope, not a table header -->
    <i18n-t keypath="support.smartSearch.headline" tag="h2" scope="global" data-reveal class="text-center text-3xl font-bold leading-tight tracking-[-0.03em] text-ink md:text-[2.6rem]">
      <template #accent>
        <span class="text-brand">{{ t('support.smartSearch.headlineAccent') }}</span>
      </template>
    </i18n-t>
    <p data-reveal class="mx-auto mt-5 max-w-xl text-center text-[17px] leading-relaxed text-ink-muted" style="--reveal-step: 1">
      {{ t('support.smartSearch.body') }}
    </p>

    <div
      ref="card"
      data-reveal
      class="smart-card relative mx-auto mt-10 max-w-2xl overflow-hidden"
      style="--reveal-step: 1"
      data-testid="support-smart-search-demo"
    >
      <div class="smart-search flex items-center gap-2.5 px-3.5 py-3 text-lg" :class="typing && 'is-typing'" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="shrink-0 text-ink-faint">
          <circle cx="10" cy="10" r="7" />
          <path d="m21 21-6-6" />
        </svg>
        <span lang="ja" class="text-ink" data-testid="support-smart-search-query">{{ query }}</span>
        <span class="smart-caret" />
      </div>

      <div>
        <div class="mt-4 mb-2.5 flex min-h-5 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p class="text-sm text-ink-muted">
            {{ t('support.smartSearch.sentences', { count: current?.count ?? 0 }) }}
          </p>
          <p v-if="filter !== 'all'" class="text-sm text-ink" data-testid="support-smart-search-caption">
            {{ t(`support.smartSearch.except.l${filter}`, { word: WORD }) }}
          </p>
        </div>

        <!-- The same segmented control as the search page's comprehension filter. -->
        <fieldset class="nd-segmented flex gap-0.5 rounded-md border border-hairline p-0.5 text-sm">
          <legend class="sr-only">i+N</legend>
          <button
            v-for="item in FILTERS"
            :key="item.id"
            type="button"
            class="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded py-1.5 transition-[background-color,color,scale] motion-reduce:transition-none"
            :class="[
              filter === item.id ? 'bg-control-hover font-semibold text-ink shadow-sm' : 'text-ink-faint hover:text-ink',
              cursor.pressing && item.id === 1 && 'scale-95',
            ]"
            :aria-pressed="filter === item.id"
            :data-testid="`support-smart-search-level-${item.id}`"
            @click="choose(item.id)"
          >
            <span class="leading-none">{{ item.id === 'all' ? t('support.smartSearch.all') : `i+${item.id}` }}</span>
            <span class="text-xs font-normal leading-none text-ink-faint tabular-nums" data-testid="support-smart-search-count">{{ item.count }}</span>
          </button>
        </fieldset>

        <ul :key="run" class="smart-list mt-3 space-y-2">
          <li
            v-for="(item, i) in shown"
            :key="item.id"
            class="smart-sub smart-rise flex items-center gap-3 p-2 pe-3 sm:gap-3.5"
            :style="{ animationDelay: `${i * 80}ms` }"
            data-testid="support-smart-search-sentence"
          >
            <img
              :src="`/assets/supporters/smart/${item.id}.webp`"
              alt=""
              width="480"
              height="270"
              class="aspect-video w-24 shrink-0 rounded-lg object-cover sm:w-36"
              data-testid="support-smart-search-frame"
            />
            <div class="min-w-0 flex-1">
              <p lang="ja" class="text-base leading-relaxed text-ink sm:text-lg">
                <span v-for="(part, j) in item.parts" :key="j" :class="part.isNew ? 'demo-new' : undefined">{{ part.text }}</span>
              </p>
              <p class="mt-0.5 text-[13px] leading-snug text-ink-muted">
                {{ t(`support.smartSearch.demo.${item.id}`) }}
                <span class="text-ink-faint">· {{ item.show }}</span>
              </p>
            </div>
            <span class="mt-1 shrink-0 self-start rounded border border-hairline px-1.5 py-0.5 text-xs leading-none text-ink-muted tabular-nums">i+{{ item.level }}</span>
          </li>
        </ul>
      </div>

      <svg
        width="26"
        height="26"
        viewBox="0 0 24 24"
        aria-hidden="true"
        class="smart-cursor"
        :class="cursor.visible && 'is-visible'"
        :style="{ translate: `${cursor.x}px ${cursor.y}px` }"
      >
        <path d="M5 3l14 8-6 1.5L10 19z" fill="#fff" stroke="#111" stroke-width="1.2" stroke-linejoin="round" />
      </svg>
    </div>
  </section>
</template>

<style scoped>
.smart-card {
  min-width: 0;
  border-radius: 1.5rem;
  background: var(--card-background);
  padding: 1.5rem;
}
@media (max-width: 639px) {
  .smart-card {
    padding: 1rem;
  }
}
/* Results sit a step below the card, as the search page draws them. */
.smart-search,
.smart-sub {
  border-radius: 0.875rem;
  background: var(--background);
}
.smart-search {
  border: 1px solid var(--line);
  transition: border-color 0.2s;
}
.smart-search.is-typing {
  border-color: var(--line-hover);
}
.smart-caret {
  width: 2px;
  height: 1.25rem;
  background: var(--ink);
  animation: smart-blink 1s steps(1) infinite;
}
@keyframes smart-blink {
  50% {
    opacity: 0;
  }
}
/* Never jump when a filter lists fewer rows. */
.smart-list {
  min-height: 19rem;
}
@media (max-width: 639px) {
  .smart-list {
    min-height: 17rem;
  }
}
.smart-rise {
  animation: smart-rise 0.5s cubic-bezier(0.2, 0, 0, 1) both;
}
@keyframes smart-rise {
  from {
    opacity: 0;
    translate: 0 0.6rem;
  }
}
.smart-cursor {
  position: absolute;
  top: 0;
  left: 0;
  opacity: 0;
  pointer-events: none;
  filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.5));
  transition:
    translate 0.9s cubic-bezier(0.16, 1, 0.3, 1),
    opacity 0.3s;
}
.smart-cursor.is-visible {
  opacity: 1;
}
/* The one mark, as on a real result: the words the reader does not know yet. It sweeps in like a highlighter. */
.demo-new {
  position: relative;
  isolation: isolate;
  color: #5eead4;
}
.demo-new::before {
  content: '';
  position: absolute;
  inset: -1px -2px;
  z-index: -1;
  border-radius: 0.25em;
  background-color: rgba(94, 234, 212, 0.13);
  transform-origin: 0 50%;
  animation: smart-mark 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.3s both;
}
@keyframes smart-mark {
  from {
    scale: 0 1;
  }
}
:global(:root[data-theme='light']) .demo-new {
  color: #0f766e;
}
:global(:root[data-theme='light']) .demo-new::before {
  background-color: rgba(15, 118, 110, 0.1);
}
@media (prefers-color-scheme: light) {
  :global(:root[data-theme='system']) .demo-new {
    color: #0f766e;
  }
  :global(:root[data-theme='system']) .demo-new::before {
    background-color: rgba(15, 118, 110, 0.1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .smart-rise,
  .demo-new::before,
  .smart-caret {
    animation: none;
  }
  .smart-cursor {
    transition: none;
  }
}
</style>
