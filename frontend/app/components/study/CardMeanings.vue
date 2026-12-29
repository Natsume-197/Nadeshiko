<script setup lang="ts">
import { mdiChevronDown, mdiChevronLeft, mdiChevronRight, mdiChevronUp } from '@mdi/js';
import YomitanContent from '~/components/search/segment/YomitanContent.vue';
import type { DictionaryPage } from '~/utils/cardDictionaries';
import { SENSES } from '~/utils/studyCardFace';
import type { CardTag } from '~/utils/wordCard';

/** What the word means, one dictionary at a time: the card is as tall with twenty of them as with one. The arrows go to
 * the next, and its name opens the list of all. */
const props = defineProps<{ pages: readonly DictionaryPage[] }>();

/** Past this the rest of a definition waits to be asked for. Its style has the same. */
const TALLEST = 320;
const PREVIEW = 60;

const { t } = useI18n();
const { formatNumber } = useFormat();
const listId = useId();

/** By its name and not its place: the reader's dictionaries can come when ours is already in sight. */
const chosen = ref<string | null>(null);
const at = computed(() => Math.max(0, props.pages.findIndex(({ id }) => id === chosen.value)));
const page = computed(() => props.pages[at.value] ?? null);
const isListed = ref(false);
const isWhole = ref(false);

function show(id: string | undefined) {
  chosen.value = id ?? null;
  isListed.value = false;
}
const step = (by: number) => show(props.pages[(at.value + by + props.pages.length) % props.pages.length]?.id);

const senses = computed(() => (isWhole.value ? page.value?.senses : page.value?.senses.slice(0, SENSES)) ?? []);
const rest = computed(() => Math.max(0, (page.value?.senses.length ?? 0) - SENSES));
const preview = ({ senses: [first] }: DictionaryPage) =>
  (first?.glosses.map(({ text }) => text).join('; ') ?? '').replace(/\s+/g, ' ').slice(0, PREVIEW);

const body = ref<HTMLElement | null>(null);
const isLong = ref(false);
watch(
  page,
  async () => {
    isWhole.value = false;
    await nextTick();
    isLong.value = (body.value?.scrollHeight ?? 0) > TALLEST + 24;
  },
  { immediate: true },
);
onMounted(() => {
  isLong.value = (body.value?.scrollHeight ?? 0) > TALLEST + 24;
});

/** Nouns and verbs have a colour of their own; the rest are grey. */
const kindOf = ({ code = '' }: CardTag) =>
  /^(n|pn)(-|$)/.test(code) ? 'is-noun' : /^v/.test(code) ? 'is-verb' : null;
</script>

<template>
  <div class="card-meanings" data-testid="study-meanings">
    <div v-if="pages.length > 1 && page" class="card-meanings__bar">
      <button type="button" class="card-meanings__name" :aria-expanded="isListed" :aria-controls="listId" data-testid="study-dictionary" @click.stop="isListed = !isListed">
        <span>{{ page.name }}</span><UiBaseIcon :path="isListed ? mdiChevronUp : mdiChevronDown" w="w-[18px]" h="h-[18px]" :size="18" />
      </button>
      <span class="card-meanings__count" data-testid="study-dictionary-count">{{ formatNumber(at + 1) }} / {{ formatNumber(pages.length) }}</span>
      <button type="button" class="card-meanings__step" :aria-label="t('study.review.previousDictionary')" data-testid="study-dictionary-previous" @click.stop="step(-1)"><UiBaseIcon :path="mdiChevronLeft" w="w-5" h="h-5" :size="20" /></button>
      <button type="button" class="card-meanings__step" :aria-label="t('study.review.nextDictionary')" data-testid="study-dictionary-next" @click.stop="step(1)"><UiBaseIcon :path="mdiChevronRight" w="w-5" h="h-5" :size="20" /></button>
    </div>
    <ul v-if="isListed && pages.length > 1" :id="listId" class="card-meanings__list" data-testid="study-dictionary-list">
      <li v-for="one in pages" :key="one.id">
        <button type="button" :aria-current="one.id === page?.id || undefined" @click.stop="show(one.id)"><b>{{ one.name }}</b><span>{{ preview(one) }}</span></button>
      </li>
    </ul>
    <template v-else-if="page">
      <div ref="body" class="card-meanings__body" :class="{ 'is-clipped': isLong && !isWhole }">
        <ol class="card-meanings__senses" data-testid="study-senses">
          <li v-for="(sense, i) in senses" :key="i">
            <span v-if="page.senses.length > 1" class="card-meanings__number" aria-hidden="true">{{ i + 1 }}</span>
            <div>
              <p v-if="sense.partsOfSpeech.length > 0" class="card-meanings__kinds"><span v-for="tag in sense.partsOfSpeech" :key="tag.label" :class="kindOf(tag)" :title="tag.title">{{ tag.label }}</span></p>
              <div v-for="(gloss, g) in sense.glosses" :key="g" :lang="gloss.lang" class="card-meanings__text">
                <YomitanContent v-if="gloss.structuredContent !== undefined" :content="gloss.structuredContent" /><template v-else>{{ gloss.text }}</template>
              </div>
            </div>
          </li>
        </ol>
      </div>
      <button v-if="!isWhole && (rest > 0 || isLong)" type="button" class="card-meanings__more" data-testid="study-more-senses" @click.stop="isWhole = true">{{ rest > 0 ? t('study.review.moreMeanings', { count: rest }) : t('tokenTooltip.kanjiArticleMore') }}</button>
    </template>
    <p v-else class="card-meanings__none">{{ t('study.review.noMeaning') }}</p>
  </div>
</template>

<style scoped>
.card-meanings {
  font-size: calc(16px * var(--card-text));
  color: var(--ink);
}

.card-meanings__bar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: -4px -4px 8px 0;
}

.card-meanings__name {
  display: flex;
  min-width: 0;
  min-height: 36px;
  align-items: center;
  gap: 4px;
  margin-inline-end: auto;
  font-size: 14px;
  font-weight: 600;
}

.card-meanings__name > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-meanings__count {
  flex-shrink: 0;
  margin-inline-end: 4px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.card-meanings__step {
  position: relative;
  display: grid;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  place-items: center;
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink-muted);
}

.card-meanings__step::after {
  position: absolute;
  inset: -5px -3px;
  content: '';
}

.card-meanings__step:hover,
.card-meanings__more:hover {
  color: var(--ink);
}

.card-meanings__list {
  max-height: 320px;
  margin: 0 -4px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.card-meanings__list button {
  display: flex;
  width: 100%;
  min-height: 40px;
  align-items: center;
  gap: 12px;
  padding: 6px 8px;
  border-radius: 8px;
  font-size: 14px;
  text-align: start;
}

.card-meanings__list :is(b, span) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-meanings__list b {
  flex: 0 0 34%;
  font-weight: 600;
}

.card-meanings__list span {
  min-width: 0;
  color: var(--ink-muted);
}

.card-meanings__list button:is(:hover, [aria-current]) {
  background: var(--surface-lift);
}

.card-meanings__list [aria-current] b {
  color: var(--card-blue);
}

.card-meanings__body.is-clipped {
  max-height: 320px;
  overflow: hidden;
  mask-image: linear-gradient(#000 calc(100% - 48px), transparent);
}

.card-meanings__senses {
  display: grid;
  gap: 10px;
}

.card-meanings__senses li {
  display: flex;
  gap: 12px;
}

.card-meanings__senses li > div {
  min-width: 0;
  flex: 1;
}

.card-meanings__number {
  display: grid;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  place-items: center;
  border: 1px solid var(--ink-faint);
  border-radius: 50%;
  font-size: 12px;
  color: var(--ink-muted);
}

.card-meanings__kinds {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  margin-bottom: 2px;
}

.card-meanings__kinds span {
  padding: 1px 8px;
  border-radius: 99px;
  background: var(--surface-lift);
  font-size: calc(12px * var(--card-text));
  font-weight: 600;
  color: var(--ink-muted);
}

.card-meanings__kinds .is-noun {
  background: color-mix(in srgb, var(--card-blue) 14%, transparent);
  color: var(--card-blue);
}

.card-meanings__kinds .is-verb {
  background: color-mix(in srgb, var(--card-green) 14%, transparent);
  color: var(--card-green);
}

.card-meanings__text {
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.card-meanings__more {
  padding: 8px 0 2px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-muted);
}

.card-meanings__none {
  font-size: calc(14px * var(--card-text));
  color: var(--ink-muted);
}
</style>
