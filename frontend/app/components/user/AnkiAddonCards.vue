<script setup lang="ts">
import type { AnkiCardsQuery, AnkiNames } from '@brigadasos/nadeshiko-shared/ankiAddon';
import type { AnkiProfile } from '~/stores/anki';
import { ankiSearch, readAnkiSearch } from '~/utils/ankiSearch';
import { PREFERRED_READING_FIELDS, PREFERRED_WORD_FIELDS } from '~/utils/ankiVocabField';
import { deckName } from '~/utils/ankiDeck';

/**
 * Which cards of an Anki that does not have to be open, and where the word is in them. All there is to go by are the
 * names that our add-on sent.
 */
const props = defineProps<{
  names: AnkiNames;
  /** What they chose the last time. */
  saved?: AnkiCardsQuery | null;
  /** How their notes are filled here, which says where the word is. */
  profile?: AnkiProfile | null;
  /** The cards are asked for the words they know: one without reviews says nothing of them. */
  forWords?: boolean;
}>();
/** Null while nothing is chosen. */
const cards = defineModel<AnkiCardsQuery | null>({ required: true });

const { t } = useI18n();

const typeOf = (name: string | undefined) => props.names.noteTypes.find((type) => type.name === name);
const profileType = typeOf(props.profile?.model);
const first = props.saved ? readAnkiSearch(props.saved.decksQuery) : null;
const choice = reactive(
  first
    ? { ...first, decks: first.decks.filter((deck) => props.names.decks.includes(deck)), type: typeOf(first.type)?.name ?? '' }
    : {
        decks: props.names.decks.filter((deck) => deck === props.profile?.deck),
        type: profileType?.name ?? '',
        written: '',
        withoutNew: props.forWords ?? false,
        withoutSuspended: props.forWords ?? false,
      },
);

const fields = computed(
  () => typeOf(choice.type)?.fields ?? [...new Set(props.names.noteTypes.flatMap((type) => type.fields))],
);
const filledWith = (marker: RegExp) => props.profile?.fields.find(({ value }) => marker.test(value))?.key;
/** Of the names, the first that is a field. */
const pick = (...names: Array<string | null | undefined>) => names.find((name) => name && fields.value.includes(name)) ?? '';
const wordField = ref(
  pick(props.saved?.wordField, filledWith(/^\{word(-dictionary)?\}$/), props.profile?.key, ...PREFERRED_WORD_FIELDS) ||
    (fields.value[0] ?? ''),
);
const readingField = ref(
  props.saved ? pick(props.saved.readingField) : pick(filledWith(/^\{word-reading(-hiragana|-katakana)?\}$/), ...PREFERRED_READING_FIELDS),
);
watch(fields, () => {
  wordField.value = pick(wordField.value, ...PREFERRED_WORD_FIELDS) || (fields.value[0] ?? '');
  readingField.value = pick(readingField.value, ...PREFERRED_READING_FIELDS);
});

/** They wrote the search themselves. It is shown until they pick a deck here instead. */
const isWritten = ref(Boolean(choice.written));

/** A deck brings the ones inside it. */
const isInside = (deck: string) => choice.decks.some((parent) => deck.startsWith(`${parent}::`));
function toggle(deck: string) {
  choice.written = '';
  isWritten.value = false;
  choice.decks = choice.decks.includes(deck) ? choice.decks.filter((one) => one !== deck) : [...choice.decks, deck];
}

const isEmpty = computed(() => choice.decks.length === 0 && !choice.type && !choice.written.trim());
watch(
  [choice, wordField, readingField],
  () => {
    cards.value =
      isEmpty.value || !wordField.value
        ? null
        : { decksQuery: ankiSearch(choice), wordField: wordField.value, readingField: readingField.value || null };
  },
  { immediate: true },
);
</script>

<template>
  <div class="anki-cards">
    <fieldset>
      <legend>{{ t('vocabulary.ankiDetect.pickDeck') }}</legend>
      <div class="anki-cards__decks">
        <label v-for="deck in names.decks" :key="deck">
          <input
            type="checkbox"
            :checked="choice.decks.includes(deck) || isInside(deck)"
            :disabled="isInside(deck)"
            data-testid="anki-cards-deck"
            @change="toggle(deck)"
          />
          <span>{{ deckName(deck) }}</span>
        </label>
      </div>
    </fieldset>

    <div class="anki-cards__fields">
      <label>
        {{ t('vocabulary.ankiDetect.pickModel') }}
        <select v-model="choice.type" class="nd-select" data-testid="anki-cards-type">
          <option value="">{{ t('vocabulary.ankiDetect.anyModel') }}</option>
          <option v-for="type in names.noteTypes" :key="type.name" :value="type.name">{{ type.name }}</option>
        </select>
      </label>
      <label>
        {{ t('vocabulary.imports.wordField') }}
        <select v-model="wordField" class="nd-select" data-testid="anki-cards-word">
          <option v-for="field in fields" :key="field" :value="field">{{ field }}</option>
        </select>
      </label>
      <label>
        {{ t('vocabulary.imports.readingField') }}
        <select v-model="readingField" class="nd-select" data-testid="anki-cards-reading">
          <option value="">—</option>
          <option v-for="field in fields" :key="field" :value="field">{{ field }}</option>
        </select>
      </label>
      <label v-if="isWritten">
        {{ t('vocabulary.imports.decksQuery') }}
        <input v-model="choice.written" type="text" class="nd-input" spellcheck="false" autocomplete="off" data-testid="anki-cards-written" />
      </label>
    </div>

    <div class="anki-cards__filters">
      <label>
        <input v-model="choice.withoutNew" type="checkbox" data-testid="anki-cards-without-new" />
        {{ t('vocabulary.ankiDetect.excludeNew') }}
      </label>
      <label v-if="forWords">
        <input v-model="choice.withoutSuspended" type="checkbox" />
        {{ t('vocabulary.ankiDetect.excludeSuspended') }}
      </label>
    </div>
  </div>
</template>

<style scoped>
.anki-cards {
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-size: 13px;
  color: var(--ink);
}

.anki-cards legend {
  margin-bottom: 6px;
  font-weight: 500;
}

.anki-cards__decks {
  max-height: 220px;
  overflow-y: auto;
  border: 1px solid var(--line-subtle);
  border-radius: 10px;
}

.anki-cards__decks label {
  display: flex;
  min-height: 40px;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  font-size: 14px;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.anki-cards__decks label:hover {
  background: var(--surface-hover);
}

.anki-cards__decks label + label {
  border-top: 1px solid var(--line-subtle);
}

.anki-cards input[type='checkbox'] {
  width: 16px;
  height: 16px;
  flex: none;
  accent-color: var(--accent);
}

.anki-cards__fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
}

.anki-cards__fields label {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
  color: var(--ink-muted);
}

.anki-cards__filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
}

.anki-cards__filters label {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  gap: 8px;
  color: var(--ink-muted);
  cursor: pointer;
}
</style>
