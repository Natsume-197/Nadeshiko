<script setup lang="ts">
import { mdiAlertCircleOutline, mdiImageOffOutline, mdiInformationOutline } from '@mdi/js';
import type { ImportProblem } from '~/composables/useStudyImport';
import type { AnkiChoice, AnkiDeck, AnkiOverview, FieldChoice } from '~/utils/studyImport/anki';
import { APP_NAMES } from '~/utils/studyImport/apps';
import { deckName } from '~/utils/ankiDeck';

/** What to bring from Anki: the decks, and where the word and what it means are in each kind of card. */
const props = defineProps<{
  overview: AnkiOverview;
  problem: ImportProblem | null;
  /** Only the words they have studied are of use, and nothing else of their cards. */
  onlyStudied?: boolean;
  /** Someone else made the deck, so it has no history to bring. */
  downloaded?: boolean;
}>();
const emit = defineEmits<{ next: [choice: AnkiChoice]; cancel: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();

/** The kinds of card with something in Japanese. */
const kinds = computed(() => new Map(props.overview.kinds.filter(({ fields }) => fields.length > 0).map((kind) => [kind.id, kind])));
const decks = computed(() => props.overview.decks.filter((deck) => deck.kinds.some(({ kind }) => kinds.value.has(kind))));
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

const counts = (deck: AnkiDeck) =>
  deck.kinds
    .filter(({ kind }) => fields.value[kind])
    .reduce((sum, { notes, fresh }) => ({ words: sum.words + notes, fresh: sum.fresh + fresh }), { words: 0, fresh: 0 });

// The ones they study, or all when they study none.
const withWords = decks.value.map((deck) => ({ id: deck.id, ...counts(deck) })).filter(({ words }) => words > 0);
const studied = withWords.filter(({ words, fresh }) => words > fresh);
const chosen = ref((studied.length > 0 ? studied : withWords).map(({ id }) => id));
const chosenDecks = computed(() => decks.value.filter(({ id }) => chosen.value.includes(id)));
const chosenKinds = computed(() => {
  const inside = new Set(chosenDecks.value.flatMap((deck) => deck.kinds.map(({ kind }) => kind)));
  return [...kinds.value.values()].filter(({ id }) => inside.has(id));
});

const withFresh = ref(!props.onlyStudied);
const total = computed(() =>
  chosenDecks.value.map(counts).reduce((sum, one) => ({ words: sum.words + one.words, fresh: sum.fresh + one.fresh }), {
    words: 0,
    fresh: 0,
  }),
);
const words = computed(() => total.value.words - (withFresh.value ? 0 : total.value.fresh));

const options = (of: readonly FieldChoice[], none: string) => [
  ...of.map(({ name }) => ({ value: name, label: name })),
  { value: null, label: none },
];
/** For each kind, what there is to say of it: where its word is and, unless it stays, what says what that means. */
const questions = computed(() =>
  chosenKinds.value.map(({ id, name, fields: words, texts }) => {
    const [field, meaning] = [fields.value[id] ?? null, meaningOf(id)];
    const others = texts.filter((text) => text.name !== field);
    return {
      id,
      name,
      field,
      words: options(words, t('study.import.choose.skip')),
      examples: words.find((word) => word.name === field)?.examples.join('、'),
      meaning,
      meanings: !props.onlyStudied && field && others.length > 0 ? options(others, t('study.import.choose.ours')) : [],
      means: others.find((text) => text.name === meaning)?.examples.join(' · '),
    };
  }),
);

/** `Japanese::Core` is Core inside Japanese. */
const deckAbout = (deck: AnkiDeck) => {
  const notes = deck.kinds.reduce((sum, kind) => sum + kind.notes, 0);
  const fresh = deck.kinds.reduce((sum, kind) => sum + kind.fresh, 0);
  return t('study.import.choose.deck', { count: formatNumber(notes), studied: formatNumber(notes - fresh) }, notes);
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
    decks: [...chosen.value],
    fields: named((kind) => fields.value[kind]),
    meanings: named((kind) => (fields.value[kind] && !props.onlyStudied ? meaningOf(kind) : null)),
    fresh: withFresh.value,
  });
</script>

<template>
  <div class="import-choice">
    <p v-if="decks.length === 0" class="import-choice__notice" role="alert">{{ t('study.import.problem.empty') }}</p>
    <template v-else>
      <p v-if="overview.noHistory" class="import-choice__notice" data-testid="study-import-no-history">
        <UiBaseIcon :path="downloaded ? mdiInformationOutline : mdiAlertCircleOutline" w="w-5" h="h-5" :size="20" />
        {{ t(downloaded ? 'study.import.downloaded.noHistory' : 'study.import.choose.noHistory') }}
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
        :name="t('study.import.choose.fresh')"
        :about="t('study.import.choose.freshAbout', { count: formatNumber(total.fresh) }, total.fresh)"
      >
        <StudySwitch v-model="withFresh" :label="t('study.import.choose.fresh')" data-testid="study-import-fresh" />
      </StudyLine>
      <StudyImportProblem v-if="problem" :problem="problem" :app="APP_NAMES.anki" class="import-choice__notice" @file="emit('cancel')" />
    </template>

    <StudyImportFoot>
      <button type="button" class="nd-btn nd-study-btn" data-testid="study-import-cancel" @click="emit('cancel')">{{ t('study.edit.cancel') }}</button>
      <button v-if="decks.length > 0" type="button" class="nd-btn-accent" :disabled="words === 0" data-testid="study-import-next" @click="next">
        {{ t('study.import.choose.next', { count: formatNumber(words) }, words) }}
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
  .import-choice__decks > p,
  .import-choice__deck {
    padding-inline: 16px;
  }

  .import-choice > :deep(.study-line) {
    border-top: 1px solid var(--study-line);
  }
}
</style>
