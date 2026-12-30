<script setup lang="ts">
import { mdiImageOffOutline, mdiInformationOutline } from '@mdi/js';
import type { ImportProblem } from '~/composables/useStudyImport';
import type { AnkiChoice, AnkiDeck, AnkiOverview, FieldChoice } from '~/utils/studyImport/anki';
import { APP_NAMES } from '~/utils/studyImport/apps';
import { deckName } from '~/utils/ankiDeck';

/** What to bring from Anki: the decks, whether their cards go on looking as they do there, and where the word and what it
 * means are in each kind of card. */
const props = defineProps<{
  overview: AnkiOverview;
  problem: ImportProblem | null;
  /** Only the words they have studied are of use, and nothing else of their cards. */
  onlyStudied?: boolean;
}>();
const emit = defineEmits<{ next: [choice: AnkiChoice]; cancel: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();

/** Every card as it is there, or one of each word with our design. */
const asInAnki = ref(!props.onlyStudied);

/** The kinds of card with something in Japanese. */
const kinds = computed(() => new Map(props.overview.kinds.filter(({ fields }) => fields.length > 0).map((kind) => [kind.id, kind])));
/** Our cards are of a word in Japanese. */
const decks = computed(() =>
  asInAnki.value ? props.overview.decks : props.overview.decks.filter((deck) => deck.kinds.some(({ kind }) => kinds.value.has(kind))),
);
const hidden = computed(() => props.overview.decks.length - decks.value.length);

/** The field with the word by kind; none for the ones that stay. */
const fields = ref<Record<string, string | null>>(
  Object.fromEntries([...kinds.value.values()].map(({ id, guess }) => [id, guess])),
);

/** The field with what the word means by kind; none where our dictionary says it. */
const meanings = ref<Record<string, string | null>>(
  Object.fromEntries([...kinds.value.values()].map(({ id, meaning }) => [id, meaning])),
);
/** The one of the word cannot be the other one too. */
const meaningOf = (id: string) => (meanings.value[id] !== fields.value[id] ? (meanings.value[id] ?? null) : null);

/** What comes of some kinds of card, and how much of it was never studied. */
const countOf = (kinds: AnkiDeck['kinds']) =>
  kinds.reduce(
    (sum, { notes, fresh, cards, freshCards }) =>
      asInAnki.value
        ? { all: sum.all + cards, fresh: sum.fresh + freshCards }
        : { all: sum.all + notes, fresh: sum.fresh + fresh },
    { all: 0, fresh: 0 },
  );
const hasWord = ({ kind }: AnkiDeck['kinds'][number]) => Boolean(fields.value[kind]);

// The ones they study, or all when they study none. A deck without a word waits to be asked for, unless they all are so.
const withWords = props.overview.decks.filter((deck) => deck.kinds.some(hasWord));
const likely = withWords.length > 0 ? withWords : decks.value;
const studied = likely.filter((deck) => deck.kinds.some(({ notes, fresh }) => notes > fresh));
const chosen = ref((studied.length > 0 ? studied : likely).map(({ id }) => id));
const chosenDecks = computed(() => decks.value.filter(({ id }) => chosen.value.includes(id)));
const chosenKinds = computed(() => {
  const inside = new Set(chosenDecks.value.flatMap((deck) => deck.kinds.map(({ kind }) => kind)));
  return [...kinds.value.values()].filter(({ id }) => inside.has(id));
});

const withFresh = ref(!props.onlyStudied);
const total = computed(() =>
  countOf(chosenDecks.value.flatMap((deck) => (asInAnki.value ? deck.kinds : deck.kinds.filter(hasWord)))),
);
const coming = computed(() => total.value.all - (withFresh.value ? 0 : total.value.fresh));

const options = (of: readonly FieldChoice[], none: string) => [
  ...of.map(({ name }) => ({ value: name, label: name })),
  { value: null, label: none },
];
/** Counted in cards when all of them come, and in words when each word has one. */
const say = (key: 'deck' | 'fresh' | 'freshAbout' | 'next', count = 0, more = {}) =>
  t(`study.import.choose.${key}${asInAnki.value ? 'Cards' : ''}`, { count: formatNumber(count), ...more }, count);

/** For each kind, what there is to say of it: where its word is and, unless it stays, what says what that means. */
const questions = computed(() =>
  chosenKinds.value.map(({ id, name, fields: words, texts }) => {
    const [field, meaning] = [fields.value[id] ?? null, meaningOf(id)];
    const others = texts.filter((text) => text.name !== field);
    return {
      id,
      name,
      field,
      words: options(words, t(asInAnki.value ? 'study.import.choose.nowhere' : 'study.import.choose.skip')),
      examples: words.find((word) => word.name === field)?.examples.join('、'),
      meaning,
      meanings:
        !props.onlyStudied && !asInAnki.value && field && others.length > 0
          ? options(others, t('study.import.choose.ours'))
          : [],
      means: others.find((text) => text.name === meaning)?.examples.join(' · '),
    };
  }),
);

/** `Japanese::Core` is Core inside Japanese. */
const deckAbout = (deck: AnkiDeck) => {
  const { all, fresh } = countOf(deck.kinds);
  return say('deck', all, { studied: formatNumber(all - fresh) });
};

/** By kind, for the ones that have it. */
const named = (fieldOf: (kind: string) => string | null | undefined) =>
  Object.fromEntries(
    [...kinds.value.keys()].flatMap((kind): Array<[string, string]> => {
      const field = fieldOf(kind);
      return field ? [[kind, field]] : [];
    }),
  );
const next = () =>
  emit('next', {
    decks: chosenDecks.value.map(({ id }) => id),
    asInAnki: asInAnki.value,
    fields: named((kind) => fields.value[kind]),
    meanings: named((kind) => (fields.value[kind] && !props.onlyStudied ? meaningOf(kind) : null)),
    fresh: withFresh.value,
  });
</script>

<template>
  <div class="import-choice">
    <fieldset v-if="!onlyStudied && overview.decks.length > 0" class="import-choice__looks">
      <legend class="sr-only">{{ t('study.import.choose.look') }}</legend>
      <StudyRadio group="nd-study-import-look" :title="t('study.card.asInAnki')" :about="t('study.import.choose.asInAnkiAbout')" :chosen="asInAnki" data-testid="study-import-as-in-anki" @choose="asInAnki = true" />
      <StudyRadio group="nd-study-import-look" :title="t('study.import.choose.asOurs')" :about="t('study.import.choose.asOursAbout')" :chosen="!asInAnki" data-testid="study-import-as-ours" @choose="asInAnki = false" />
    </fieldset>
    <p v-if="decks.length === 0" class="import-choice__notice" role="alert">{{ t('study.import.problem.empty') }}</p>
    <template v-else>
      <p v-if="overview.noHistory" class="import-choice__notice" data-testid="study-import-no-history">
        <UiBaseIcon :path="mdiInformationOutline" w="w-5" h="h-5" :size="20" />
        {{ t('study.import.choose.noHistory') }}
      </p>
      <p v-if="overview.noMedia && !onlyStudied" class="import-choice__notice" data-testid="study-import-no-media">
        <UiBaseIcon :path="mdiImageOffOutline" w="w-5" h="h-5" :size="20" />
        {{ t('study.import.choose.noMedia') }}
      </p>

      <fieldset class="import-choice__decks">
        <legend class="sr-only">{{ t('study.import.choose.decks') }}</legend>
        <div>
          <label v-for="deck in decks" :key="deck.id" class="import-choice__deck">
            <input v-model="chosen" type="checkbox" :value="deck.id" />
            <span><b>{{ deckName(deck.name) }}</b><small>{{ deckAbout(deck) }}</small></span>
          </label>
        </div>
        <p v-if="hidden > 0">{{ t('study.import.choose.others', { count: formatNumber(hidden) }, hidden) }}</p>
      </fieldset>

      <template v-for="kind in questions" :key="kind.id">
        <StudyLine :name="t('study.import.choose.field', { kind: kind.name })">
          <template v-if="kind.examples" #note><small class="nd-sentence-ja" lang="ja">{{ kind.examples }}</small></template>
          <StudySelect
            :model-value="kind.field"
            :name="t('study.import.choose.field', { kind: kind.name })"
            :options="kind.words"
            :test-id="`study-import-field-${kind.id}`"
            @update:model-value="fields[kind.id] = $event"
          />
        </StudyLine>
        <StudyLine v-if="kind.meanings.length > 0" :name="t('study.import.choose.meaning', { kind: kind.name })">
          <template v-if="kind.means" #note><small>{{ kind.means }}</small></template>
          <StudySelect
            :model-value="kind.meaning"
            :name="t('study.import.choose.meaning', { kind: kind.name })"
            :options="kind.meanings"
            :test-id="`study-import-meaning-${kind.id}`"
            @update:model-value="meanings[kind.id] = $event"
          />
        </StudyLine>
      </template>
      <StudyLine
        v-if="!onlyStudied && !overview.noHistory && total.fresh > 0"
        :name="say('fresh')"
        :about="say('freshAbout', total.fresh)"
      >
        <StudySwitch v-model="withFresh" :label="say('fresh')" data-testid="study-import-fresh" />
      </StudyLine>
      <StudyImportProblem v-if="problem" :problem="problem" :app="APP_NAMES.anki" class="import-choice__notice" @file="emit('cancel')" />
    </template>

    <StudyImportFoot>
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-import-cancel" @click="emit('cancel')">{{ t('study.edit.cancel') }}</button>
      <button v-if="decks.length > 0" type="button" class="nd-btn-accent" :disabled="coming === 0" data-testid="study-import-next" @click="next">
        {{ say('next', coming) }}
      </button>
    </StudyImportFoot>
  </div>
</template>

<style scoped>
.import-choice__notice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 0 20px 16px;
  font-size: 14px;
  line-height: 1.55;
}

.import-choice__notice > :first-child {
  flex-shrink: 0;
  color: var(--study-learn);
}

.import-choice__looks {
  display: grid;
  gap: 8px;
  padding: 0 20px 18px;
}

.import-choice__decks > div {
  max-height: 364px;
  overflow-y: auto;
  border-top: 1px solid var(--study-line);
}

.import-choice__decks > p {
  padding: 12px 20px;
  border-top: 1px solid var(--study-line);
  font-size: 13px;
  color: var(--ink-muted);
}

.import-choice__deck {
  display: flex;
  min-height: 60px;
  align-items: center;
  gap: 14px;
  padding: 8px 20px;
  cursor: pointer;
}

.import-choice__deck + .import-choice__deck {
  border-top: 1px solid var(--study-line);
}

.import-choice__deck:hover {
  background: var(--surface-hover);
}

.import-choice__deck input {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  accent-color: var(--accent);
}

.import-choice__deck span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.import-choice__deck b {
  display: block;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.45;
}

.import-choice__deck small {
  font-size: 13px;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .import-choice__notice,
  .import-choice__looks,
  .import-choice__decks > p,
  .import-choice__deck {
    padding-inline: 16px;
  }

  .import-choice > :deep(.study-line) {
    border-top: 1px solid var(--study-line);
  }
}
</style>
