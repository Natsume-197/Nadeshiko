<script setup lang="ts">
import type { KanjiCardData } from '~/utils/kanjiLookup';
import { kanjiReadingsInWord } from '~/utils/kanjiReading';

/** The kanji of a word, a row for each: how this word reads it, its other readings and what it means. Pressing one opens
 * how it is written, its parts and another word that has it. */
const props = defineProps<{
  kanji: readonly KanjiCardData[];
  furigana: ReadonlyArray<{ text: string; reading: string }>;
  headword: string;
}>();

/** What a closed row has room for. */
const READINGS = 3;
const MEANINGS = 3;

const { t } = useI18n();
const localePath = useLocalePath();
const id = useId();
const opened = ref<string | null>(null);
watch(
  () => props.headword,
  () => {
    opened.value = null;
  },
);

/** `た.べる` in what the kanji says and the kana written after it. */
function partsOf(reading: string) {
  const [stem = '', tail = ''] = reading.replace(/-/g, '').split('.');
  return { stem, tail };
}

const rows = computed(() => {
  const readings = new Map(props.kanji.map((one) => [one.character, one.readings.map(({ reading }) => reading)]));
  const here = kanjiReadingsInWord(props.furigana, (character) => readings.get(character) ?? []);
  return props.kanji.map((one) => {
    const used = here.get(one.character);
    const others = (readings.get(one.character) ?? []).filter((reading) => reading !== used);
    const isOpen = opened.value === one.character;
    return {
      ...one,
      isOpen,
      used: used ? partsOf(used) : null,
      others: (isOpen ? others : others.slice(0, READINGS)).map(partsOf),
      means: (isOpen ? one.meanings : one.meanings.slice(0, MEANINGS)).join(', '),
      other: one.words.find((word) => word.headword !== props.headword) ?? null,
    };
  });
});
</script>

<template>
  <ul class="kanji-rows" data-testid="study-kanji">
    <li v-for="(one, i) in rows" :key="one.character" class="kanji-row" :class="{ 'is-open': one.isOpen }">
      <button type="button" class="kanji-row__head" :aria-expanded="one.isOpen" :aria-controls="`${id}-${i}`" @click.stop="opened = one.isOpen ? null : one.character">
        <span class="kanji-row__sign" lang="ja">{{ one.character }}</span>
        <span class="kanji-row__about">
          <span class="kanji-row__readings" lang="ja">
            <b v-if="one.used" data-testid="study-kanji-used">{{ one.used.stem }}<i v-if="one.used.tail">{{ one.used.tail }}</i></b>
            <span v-for="(reading, r) in one.others" :key="r">{{ reading.stem }}<i v-if="reading.tail">{{ reading.tail }}</i></span>
          </span>
          <span class="kanji-row__means" :lang="one.meaningsLanguage">{{ one.means }}</span>
        </span>
        <span v-if="one.jlpt" class="kanji-row__level">N{{ one.jlpt }}</span>
      </button>
      <div v-if="one.isOpen" :id="`${id}-${i}`" class="kanji-row__more" data-testid="study-kanji-more">
        <svg v-if="one.strokes.length > 0" viewBox="0 0 109 109">
          <title>{{ t('tokenTooltip.kanjiStrokeOrder', { kanji: one.character }) }}</title>
          <path v-for="(stroke, s) in one.strokes" :key="s" :d="stroke" :class="`is-${s % 5}`" />
        </svg>
        <dl>
          <template v-if="one.components.length > 0">
            <dt>{{ t('tokenTooltip.kanjiParts') }}</dt>
            <dd><span v-for="part in one.components" :key="part.character"><b lang="ja">{{ part.character }}</b><small v-if="part.meaning">{{ part.meaning }}</small></span></dd>
          </template>
          <template v-if="one.other">
            <dt>{{ t('study.review.alsoIn') }}</dt>
            <dd><span><b lang="ja"><ruby v-if="one.other.reading">{{ one.other.headword }}<rt>{{ one.other.reading }}</rt></ruby><template v-else>{{ one.other.headword }}</template></b><small v-if="one.other.gloss">{{ one.other.gloss }}</small></span></dd>
          </template>
        </dl>
        <NuxtLink :to="localePath(`/kanji/${one.character}`)" target="_blank" class="kanji-row__page" @click.stop>{{ t('tokenTooltip.kanjiPage') }}</NuxtLink>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.kanji-rows {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 8px;
  font-size: calc(14px * var(--card-text, 1));
}

.kanji-row {
  border-radius: 10px;
  background: var(--card-panel);
}

.kanji-row__head {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 10px;
  text-align: start;
}

.kanji-row__sign {
  display: grid;
  width: 46px;
  height: 46px;
  flex-shrink: 0;
  place-items: center;
  border-radius: 9px;
  background: var(--surface-lift);
  font-family: var(--card-ja);
  font-size: 30px;
  line-height: 1;
  color: var(--ink);
}

.kanji-row__about {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.kanji-row__readings {
  display: flex;
  flex-wrap: wrap;
  gap: 0 10px;
  font-size: calc(15px * var(--card-text, 1));
  color: var(--ink-muted);
}

/* The readings that do not fit in the line of a closed row wait for it to open. */
.kanji-row:not(.is-open) .kanji-row__readings {
  max-height: 1.5em;
  overflow: hidden;
  line-height: 1.5;
}

.kanji-row__readings b {
  font-weight: 700;
  color: var(--card-blue);
}

.kanji-row__readings i {
  font-style: normal;
  opacity: 0.65;
}

.kanji-row__means {
  color: var(--ink);
  overflow-wrap: anywhere;
}

.kanji-row:not(.is-open) .kanji-row__means {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kanji-row__level {
  align-self: flex-start;
  padding: 0 5px;
  border: 1px solid var(--line);
  border-radius: 5px;
  font-size: 12px;
  color: var(--ink-muted);
}

.kanji-row__more {
  display: grid;
  grid-template-columns: 104px minmax(0, 1fr);
  gap: 4px 14px;
  margin: 0 10px;
  padding: 12px 0;
  border-top: 1px solid var(--line-subtle);
}

.kanji-row__more svg {
  width: 104px;
  border-radius: 9px;
  background: var(--surface);
  fill: none;
  stroke-width: 4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.kanji-row__more .is-0 { stroke: light-dark(#c4453f, #ff8d89); }
.kanji-row__more .is-1 { stroke: light-dark(#b06a10, #f2bd6b); }
.kanji-row__more .is-2 { stroke: light-dark(#33805a, #8fd0a8); }
.kanji-row__more .is-3 { stroke: light-dark(#2f6db3, #93b9e6); }
.kanji-row__more .is-4 { stroke: light-dark(#7a52b3, #c3a4ec); }

.kanji-row__more dl {
  min-width: 0;
  grid-column: 2;
}

.kanji-row__more dt {
  font-size: 12px;
  color: var(--ink-muted);
}

.kanji-row__more dd {
  display: flex;
  flex-wrap: wrap;
  gap: 0 12px;
  margin-bottom: 8px;
}

.kanji-row__more dd b {
  margin-inline-end: 5px;
  font-family: var(--card-ja);
  font-size: 20px;
  font-weight: 400;
  color: var(--ink);
}

.kanji-row__more small {
  font-size: 13px;
  color: var(--ink-muted);
}

.kanji-row__more rt {
  font-size: 10px;
  color: var(--ink-muted);
}

.kanji-row__page {
  grid-column: 2;
  justify-self: start;
  padding: 6px 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-muted);
}

.kanji-row__page:hover {
  color: var(--ink);
}

@media (min-width: 760px) {
  .kanji-rows {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .kanji-row:only-child {
    grid-column: 1 / -1;
  }
}
</style>
