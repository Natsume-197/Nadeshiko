<script setup lang="ts">
import { mdiArrowRight, mdiChevronDown } from '@mdi/js';
import { handleApiError } from '~/utils/apiError';
import { buildSentencePath } from '~/utils/routes';
import { type SaidWordChange, saidWordsApi } from '~/utils/saidWords';
import type { FoundWord } from '~/utils/studyCards';
import { glossLanguageFor } from '~/utils/wordCard';

/** What our model changed in the words of a title, for an admin: each change opens to its sentences, and there it can be put
 * right. */
const props = defineProps<{ media: string; q: string }>();
const changes = defineModel<SaidWordChange[]>({ required: true });

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();

/** So many sentences are enough to judge a change. */
const FEW = 20;

const idOf = ({ surface, before, now, isName, byHand }: SaidWordChange) =>
  [surface, before?.wordId, now?.wordId, isName, byHand].join(':');
const rows = computed(() =>
  changes.value
    .filter(({ surface, before, now }) =>
      [surface, before?.headword, before?.reading, now?.headword, now?.reading].some((text) => text?.includes(props.q)),
    )
    .map((change) => ({ id: idOf(change), change })),
);
const nowOf = ({ now, isName }: SaidWordChange) =>
  now?.headword ?? t(isName ? 'study.cards.changed.name' : 'study.cards.changed.none');
const isBack = ({ before, now }: SaidWordChange) => before === null || before.wordId === now?.wordId;

const opened = ref<string | null>(null);
const whole = ref(false);
function toggle(id: string) {
  opened.value = opened.value === id ? null : id;
  whole.value = false;
}

const saving = ref(false);
async function choose(change: SaidWordChange, to: 'before' | number) {
  saving.value = true;
  try {
    ({ changes: changes.value } = await saidWordsApi.choose(props.media, change, to, glossLanguageFor(locale.value)));
  } finally {
    saving.value = false;
  }
}
const goBack = (change: SaidWordChange) =>
  choose(change, 'before').catch((error: unknown) => handleApiError('study:said-word-failed', error));

/** The change that is being given another word. */
const picking = shallowRef<SaidWordChange | null>(null);
/** Without how its end was drawn out or cut short, that no word of the dictionary has: すみませんー. */
const picked = computed(() => ({ key: '', word: { headword: picking.value?.surface.replace(/(?<=.)[ー～っッ]+$/, '') ?? '' } }));
const pick = async ({ wordId }: FoundWord) => {
  if (picking.value) await choose(picking.value, wordId);
};
</script>

<template>
  <div class="changed" data-testid="study-changed">
    <p v-if="rows.length === 0" class="changed__nothing">{{ t('study.cards.none.title') }}</p>
    <template v-else>
      <div class="changed__head" aria-hidden="true">
        <span>{{ t('study.cards.changed.written') }}</span>
        <span>{{ t('study.cards.changed.before') }}</span>
        <span>{{ t('study.cards.changed.now') }}</span>
        <span class="changed__count">{{ t('study.cards.changed.sentences') }}</span>
      </div>
      <ul>
        <li v-for="{ id, change } in rows" :key="id" class="changed__one" :class="{ 'is-open': opened === id }">
          <button type="button" class="changed__row" :aria-expanded="opened === id" :data-testid="`study-changed-${change.surface}`" @click="toggle(id)">
            <span class="changed__written" lang="ja">{{ change.surface }}</span>
            <span class="changed__word">
              <span class="sr-only">{{ t('study.cards.changed.before') }}</span>
              <template v-if="change.before"><b lang="ja">{{ change.before.headword }}</b><small>{{ change.before.gloss }}</small></template>
              <template v-else>—</template>
            </span>
            <span class="changed__word">
              <UiBaseIcon :path="mdiArrowRight" w="w-4" h="h-4" :size="15" class="changed__arrow" />
              <span class="sr-only">{{ t('study.cards.changed.now') }}</span>
              <b :lang="change.now ? 'ja' : undefined" :class="{ 'is-none': !change.now }">{{ nowOf(change) }}</b>
              <small v-if="change.now">{{ change.now.gloss }}</small>
              <i v-if="change.byHand" class="changed__tag">{{ t('study.cards.changed.byHand') }}</i>
              <i v-else-if="change.isDoubtful" class="changed__tag is-doubtful">{{ t('study.cards.changed.doubtful') }}</i>
            </span>
            <span class="changed__count">
              {{ formatNumber(change.sentences.length) }}
              <UiBaseIcon :path="mdiChevronDown" w="w-4" h="h-4" :size="18" class="changed__chevron" />
            </span>
          </button>
          <div v-if="opened === id" class="changed__more">
            <ul>
              <li v-for="one in whole ? change.sentences : change.sentences.slice(0, FEW)" :key="`${one.segmentId}:${one.start}`">
                <NuxtLink :to="localePath(buildSentencePath(one.publicId))" target="_blank">
                  <span lang="ja">{{ one.ja.slice(0, one.start) }}<mark>{{ change.surface }}</mark>{{ one.ja.slice(one.start + change.surface.length) }}</span>
                  <small v-if="one.translation">{{ one.translation }}</small>
                </NuxtLink>
              </li>
            </ul>
            <div class="changed__do">
              <button v-if="!isBack(change)" type="button" class="nd-btn nd-study-btn" :disabled="saving" data-testid="study-changed-back" @click="goBack(change)">{{ t('study.cards.changed.back') }}</button>
              <button type="button" class="nd-btn nd-study-btn" :disabled="saving" data-testid="study-changed-other" @click="picking = change">{{ t('study.cards.changed.other') }}</button>
              <button v-if="!whole && change.sentences.length > FEW" type="button" class="changed__all" @click="whole = true">{{ t('study.cards.changed.all', { count: formatNumber(change.sentences.length) }) }}</button>
            </div>
          </div>
        </li>
      </ul>
    </template>
    <StudyCardsWordPicker :open="picking !== null" :card="picked" :about="t('study.cards.changed.about')" :move="pick" @close="picking = null" />
  </div>
</template>

<style scoped>
.changed__nothing {
  padding: 48px 20px;
  text-align: center;
  color: var(--ink-muted);
}

.changed__head,
.changed__row {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr) minmax(0, 1.5fr) 72px;
  align-items: center;
  gap: 0 24px;
  padding-inline: 20px;
  font-size: 14px;
  text-align: start;
}

.changed__head {
  height: 44px;
  border-bottom: 1px solid var(--line);
  font-size: 13px;
  color: var(--ink-faint);
}

.changed__one {
  border-bottom: 1px solid var(--study-line);
}

.changed__one:last-child {
  border-bottom: 0;
}

.changed__row {
  min-height: 48px;
}

.changed__row:hover {
  background: color-mix(in srgb, var(--ink) 3.5%, transparent);
}

.changed__row:focus-visible {
  outline-offset: -2px;
}

.changed__written {
  overflow: hidden;
  font-size: 18px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.changed__word {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

.changed__word b {
  flex-shrink: 0;
  font-size: 16px;
  font-weight: 500;
}

.changed__word b.is-none {
  font-size: 14px;
  font-weight: 400;
  color: var(--ink-muted);
}

.changed__word small {
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  color: var(--ink-faint);
}

.changed__arrow {
  flex-shrink: 0;
  color: var(--ink-faint);
}

.changed__tag {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 6px;
  font-size: 12px;
  font-style: normal;
  color: var(--ink-muted);
  background: var(--surface-lift);
}

.changed__tag.is-doubtful {
  color: var(--study-learn);
}

.changed__count {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.changed__row .changed__count {
  color: var(--ink-muted);
}

.changed__chevron {
  color: var(--ink-faint);
  transition: transform 0.15s ease;
}

.is-open .changed__chevron {
  transform: rotate(180deg);
}

.changed__more {
  padding: 2px 20px 18px;
}

.changed__more a {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding-block: 7px;
  font-size: 15px;
}

.changed__more a:hover span {
  text-decoration: underline;
  text-decoration-color: var(--ink-faint);
  text-underline-offset: 4px;
}

.changed__more small {
  font-size: 13px;
  color: var(--ink-faint);
}

.changed__more mark {
  font-weight: 600;
  color: var(--ink);
  background: color-mix(in srgb, var(--study-learn) 24%, transparent);
}

.changed__do {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
  padding-top: 12px;
}

.changed__do .nd-btn {
  height: 38px;
  border-radius: 8px;
}

.changed__all {
  padding: 8px;
  font-size: 14px;
  color: var(--ink-muted);
}

.changed__all:hover {
  color: var(--ink);
}

@media (max-width: 720px) {
  .changed__head {
    display: none;
  }

  .changed__row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 3px 12px;
    padding: 12px 16px;
  }

  .changed__word {
    grid-column: 1 / -1;
  }

  .changed__row .changed__count {
    grid-row: 1;
    grid-column: 2;
  }

  .changed__more {
    padding-inline: 16px;
  }
}
</style>
