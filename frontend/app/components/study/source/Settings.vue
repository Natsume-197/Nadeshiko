<script setup lang="ts">
import { mdiCheck } from '@mdi/js';
import { SOURCE_AMOUNTS, withoutPlus, WORD_KINDS, type KanjiSelection } from '@brigadasos/nadeshiko-shared/studyApi';
import { isShow } from '~/composables/useSourceChoices';
import type { CountedSource, SourceName, SourceOptions, StudySource, WordKind } from '~/utils/study';
import { partTexts } from '~/utils/studyDecks';

/** Which words of a source come, and which of them go first. */
const props = defineProps<{
  source: SourceName & Pick<StudySource, 'episodes'>;
  /** What it gives as it is now. Null until it is known. */
  counted: CountedSource | null;
  /** Its deck takes the words of all of them together, by an order of its own. */
  mixed?: boolean;
  /** Allows changing a draft kanji source's skill and unit before it is saved. */
  editableKanji?: boolean;
  /** Allows editing the raw kanji list on custom or filtered selections. */
  editableCharacters?: boolean;
  /** They have Plus. */
  plus: boolean;
}>();
const emit = defineEmits<{ 'update:kanji': [value: KanjiSelection] }>();
const model = defineModel<SourceOptions>({ required: true });

const { t } = useI18n();
const { formatNumber, formatPercent } = useFormat();
const { whatOf, firstOf, scenes } = useSourceChoices();

const set = (change: Partial<SourceOptions>) => {
  model.value = { ...model.value, ...change };
};
const field = <K extends keyof SourceOptions>(key: K) =>
  computed({ get: () => model.value[key], set: (value: SourceOptions[K]) => set({ [key]: value } as Partial<SourceOptions>) });

/** What the options do. Without Plus, what is part of it waits as it was chosen. */
const does = computed(() => (props.plus || !isShow(props.source) ? model.value : withoutPlus(model.value)));
/** The option of Plus that was pressed without it: a box under its menu says so, and nothing changes. */
const locked = ref<string | null>(null);

const whats = computed(() => whatOf(props.source));
const what = computed({
  get: () => model.value.what,
  set: (value) => {
    if (value === model.value.what) return;
    set({ what: value, skip: 0, amount: value === 'all' ? 0 : SOURCE_AMOUNTS[value].usual });
  },
});
const firsts = computed(() => firstOf(props.source).map((choice) => ({ ...choice, plus: Boolean(choice.plus) && !props.plus })));
const order = computed({
  get: () => (firsts.value.some(({ value }) => value === does.value.order) ? does.value.order : 'usual'),
  set: (value) => {
    const choice = firsts.value.find((one) => one.value === value);
    locked.value = choice?.plus ? choice.label : null;
    if (!choice?.plus && value !== does.value.order) set({ order: value });
  },
});
/** Of a show with more than one. A new source has them once it is counted. */
const episodes = computed(() => props.counted?.episodes ?? props.source.episodes);
const parts = computed(() => partTexts(props.source.media));
const isEpisodeLocked = ref(false);
const byEpisode = computed({
  get: () => does.value.byEpisode,
  set: (value) => {
    if (props.plus) set({ byEpisode: value });
    else isEpisodeLocked.value = true;
  },
});
const kanjiSkills = computed(() =>
  (['writing', 'recognition', 'both'] as const).map((value) => ({
    value,
    label: t(`study.kanji.${value}`),
    about: t(`study.kanji.${value}About`),
  })),
);
const kanjiUnits = computed(() => [
  { value: 'word' as const, label: t('study.kanji.word'), about: t('study.kanji.wordAbout') },
  { value: 'homophones' as const, label: t('study.kanji.homophones'), about: t('study.kanji.homophonesAbout') },
  { value: 'character' as const, label: t('study.kanji.character'), about: t('study.kanji.characterAbout') },
]);
/** Keeps graduated `previous` kanji intact when temporarily switching to individual-character mode and back. */
const savedPrevious = ref<string | undefined>(props.source.kanji?.previous);
watch(
  () => props.source.kanji?.previous,
  (value) => {
    if (value !== undefined) savedPrevious.value = value;
  },
);
function patchKanji(change: {
  skill?: KanjiSelection['skill'];
  unit?: 'word' | 'homophones' | 'character';
  characters?: string;
}) {
  const current = props.source.kanji;
  if (!current) return;
  const nextUnit = change.unit ?? current.unit ?? 'character';
  const wordUnit = nextUnit === 'word' || nextUnit === 'homophones';
  const prev = current.previous ?? savedPrevious.value;
  emit('update:kanji', {
    name: current.name,
    characters: change.characters ?? current.characters,
    skill: change.skill ?? current.skill,
    ...(wordUnit ? { unit: nextUnit, ...(prev !== undefined && { previous: prev }) } : {}),
  });
}
const kanjiSkill = computed<KanjiSelection['skill']>({
  get: () => props.source.kanji?.skill ?? 'writing',
  set: (value) => patchKanji({ skill: value }),
});
const kanjiUnit = computed<'word' | 'homophones' | 'character'>({
  get: () => {
    const unit = props.source.kanji?.unit;
    return unit === 'word' || unit === 'homophones' ? unit : 'character';
  },
  set: (value) => patchKanji({ unit: value }),
});
const kanjiText = ref(props.source.kanji?.characters ?? '');
watch(
  () => props.source.kanji?.characters,
  (value) => {
    if (value === undefined) return;
    const cleaned = [...new Set(kanjiText.value.match(/\p{Unified_Ideograph}/gu) ?? [])].join('');
    if (cleaned !== value) kanjiText.value = value;
  },
);
watch(kanjiText, (value) => {
  if (!props.editableKanji || !props.editableCharacters || !props.source.kanji) return;
  const characters = [...new Set(value.match(/\p{Unified_Ideograph}/gu) ?? [])].join('');
  if (characters !== props.source.kanji.characters) patchKanji({ characters });
});
const kanjiOnly = field('kanjiOnly');
const scenesFrom = field('scenes');
const amount = field('amount');
const skip = field('skip');
const most = computed(() => (model.value.what === 'all' ? 0 : SOURCE_AMOUNTS[model.value.what].most));
const hasTop = computed(() => model.value.what === 'common' || model.value.what === 'story');
watch(amount, (value) => {
  if (hasTop.value && skip.value >= value) skip.value = Math.max(0, value - 1);
});

/** How much of it they understand today, in the hundred. The rest is what the words would add. */
const now = computed(() => (props.counted?.understood == null ? null : Math.floor(props.counted.understood)));
const least = computed(() => Math.min(99, (now.value ?? 0) + 1));
/** Nobody asks to understand less than they do. */
watch(
  [now, () => model.value.what],
  () => {
    if (model.value.what !== 'cover' || now.value === null) return;
    if (amount.value <= now.value) amount.value = Math.min(100, Math.max(SOURCE_AMOUNTS.cover.usual, now.value + 10));
  },
  { immediate: true },
);
const share = computed({
  get: () => amount.value,
  set: (value) => {
    amount.value = Math.max(least.value, value);
  },
});

const kinds = computed(() => {
  const counts = props.counted?.kinds;
  return WORD_KINDS.filter((kind) => counts?.[kind] !== 0).map((kind) => ({
    kind,
    name: t(`study.source.kinds.${kind}`),
    count: counts?.[kind],
    isOn: !model.value.without.includes(kind),
  }));
});
const isWithout = computed(() => kinds.value.some(({ isOn }) => !isOn));
function toggle(kind: WordKind) {
  const { without } = model.value;
  set({ without: without.includes(kind) ? without.filter((one) => one !== kind) : [...without, kind] });
}
</script>

<template>
  <div class="source-settings" data-testid="study-source-options">
    <StudyGroup v-if="source.kanji" :title="t('study.new.ways.kanji')">
      <StudyLine :name="t('study.kanji.skill')">
        <StudySelect
          v-if="editableKanji"
          v-model="kanjiSkill"
          :options="kanjiSkills"
          :name="t('study.kanji.skill')"
          test-id="kanji-study-skill"
        />
        <template v-else>{{ t(`study.kanji.${source.kanji.skill}`) }}</template>
      </StudyLine>
      <StudyLine :name="t('study.kanji.unit')">
        <StudySelect
          v-if="editableKanji"
          v-model="kanjiUnit"
          :options="kanjiUnits"
          :name="t('study.kanji.unit')"
          test-id="kanji-study-unit"
        />
        <template v-else>{{ t(`study.kanji.${source.kanji.unit ?? 'character'}`) }}</template>
      </StudyLine>
      <StudyLine v-if="!mixed" :name="t('study.source.first.label')">
        <StudySelect v-model="order" :options="firsts" :name="t('study.source.first.label')" test-id="study-source-first" />
      </StudyLine>
      <div v-if="editableKanji && editableCharacters" class="source-settings__chars">
        <textarea
          v-model="kanjiText"
          class="nd-input"
          rows="3"
          lang="ja"
          spellcheck="false"
          :aria-label="t('study.kanji.custom')"
          :placeholder="t('study.kanji.customPlaceholder')"
          data-testid="kanji-study-chars"
        />
      </div>
    </StudyGroup>
    <StudyGroup v-else :title="t('study.source.group')">
      <StudyLine v-if="episodes" :name="t(parts.by)" :about="t(parts.byAbout)">
        <span class="source-settings__switch">
          <StudyPlusMark v-if="!plus" />
          <StudySwitch v-model="byEpisode" :label="t(parts.by)" data-testid="study-source-by-episode" />
        </span>
        <template v-if="isEpisodeLocked" #under>
          <StudyPlusNote :title="t('study.plus.option', { name: t(parts.by) })" :text="t('study.plus.trial')" feature="study_episode" placement="study_source_episode" apart class="source-settings__plus" />
        </template>
      </StudyLine>
      <StudySourceEpisode v-if="episodes && byEpisode" :media="source.media" :episodes="episodes" :options="model" class="source-settings__episode" @choose="set" />
      <StudyLine :name="t('study.source.what.label')">
        <StudySelect v-model="what" :options="whats" :name="t('study.source.what.label')" test-id="study-source-what" />
      </StudyLine>
      <div v-if="model.what === 'cover'" class="source-settings__cover">
        <p><span>{{ t('study.source.cover') }}</span><strong>{{ t('study.source.coverOf', { share: formatPercent(share / 100) }) }}</strong></p>
        <StudySlider v-model="share" :label="t('study.source.cover')" :min="0" :max="100" :mark="now ?? undefined" :text="formatPercent(share / 100)" data-testid="study-source-cover" />
        <small v-if="now !== null">{{ t('study.source.coverNow', { share: formatPercent(now / 100) }) }}</small>
      </div>
      <StudyLine v-else-if="model.what === 'times'" :name="t('study.source.atLeast')">
        <StudyAmount v-model="amount" :label="t('study.source.atLeast')" :unit="t('study.source.times', amount)" :min="1" :max="most" data-testid="study-source-amount" />
      </StudyLine>
      <template v-else-if="hasTop">
        <StudyLine :name="t(`study.source.${model.what === 'common' ? 'top' : 'first'}Words`)">
          <StudyAmount v-model="amount" :label="t(`study.source.${model.what === 'common' ? 'top' : 'first'}Words`)" :unit="t('study.source.words', amount)" :min="1" :max="most" data-testid="study-source-amount" />
        </StudyLine>
        <StudyLine :name="t('study.source.skip')">
          <StudyAmount v-model="skip" :label="t('study.source.skip')" :unit="t('study.source.words', skip)" :min="0" :max="Math.max(0, amount - 1)" data-testid="study-source-skip" />
        </StudyLine>
      </template>
      <StudyLine v-if="!mixed" :name="t('study.source.first.label')">
        <StudySelect v-model="order" :options="firsts" :name="t('study.source.first.label')" test-id="study-source-first" />
        <template v-if="locked" #under>
          <StudyPlusNote :title="t('study.plus.option', { name: locked })" :text="t('study.plus.trial')" feature="study_order" placement="study_source_first" apart class="source-settings__plus" />
        </template>
      </StudyLine>
      <StudyLine :name="t('study.source.kanjiOnly')">
        <StudySwitch v-model="kanjiOnly" :label="t('study.source.kanjiOnly')" data-testid="study-source-kanji" />
      </StudyLine>
    </StudyGroup>
    <StudyGroup v-if="source.media" :title="t('study.settings.cards')">
      <StudyLine :name="t('study.source.scenes.label')">
        <StudySelect v-model="scenesFrom" :options="scenes" :name="t('study.source.scenes.label')" test-id="study-source-scenes" />
      </StudyLine>
    </StudyGroup>
    <StudyGroup v-if="!source.kanji" :title="t('study.source.kinds.title')">
      <template #side>
        <button type="button" class="source-settings__all" data-testid="study-source-kinds-all" @click="set({ without: isWithout ? [] : [...WORD_KINDS] })">
          {{ t(isWithout ? 'study.source.kinds.all' : 'study.source.kinds.none') }}
        </button>
      </template>
      <ul class="source-settings__kinds">
        <li v-for="{ kind, name, count, isOn } in kinds" :key="kind">
          <button type="button" :aria-pressed="isOn" :data-testid="`study-source-kind-${kind}`" @click="toggle(kind)">
            <i><UiBaseIcon v-if="isOn" :path="mdiCheck" w="w-3.5" h="h-3.5" :size="14" /></i>
            <span>{{ name }}</span>
            <small v-if="count !== undefined">{{ formatNumber(count) }}</small>
          </button>
        </li>
      </ul>
    </StudyGroup>
  </div>
</template>

<style scoped>
.source-settings {
  display: grid;
  gap: 12px;
}

.source-settings__chars {
  padding: 12px 20px 14px;
  border-top: 1px solid var(--study-line);
}

.source-settings__chars textarea {
  width: 100%;
  padding: 10px 12px;
  font-size: 16px;
  line-height: 1.6;
  resize: vertical;
}

.source-settings__cover {
  padding: 14px 20px 16px;
  border-top: 1px solid var(--study-line);
  font-size: 15px;
  font-weight: 600;
}

.source-settings__cover p {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 13px;
}

.source-settings__cover strong {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.source-settings__cover small {
  display: block;
  margin-top: 13px;
  font-size: 13px;
  font-weight: 400;
  line-height: 20px;
  color: var(--study-due);
}

.source-settings__switch {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
}

.source-settings__episode {
  padding: 10px 20px;
  border-top: 1px solid var(--study-line);
  font-size: 15px;
  font-weight: 600;
}

.source-settings__plus {
  margin-block: 6px 4px;
}

.source-settings__all {
  height: 28px;
  margin-inline-end: -10px;
  padding-inline: 10px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-muted);
}

.source-settings__all:hover {
  background: var(--surface-lift);
  color: var(--ink);
}

.source-settings__kinds {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--study-line);
}

.source-settings__kinds button {
  display: flex;
  width: 100%;
  height: 42px;
  align-items: center;
  gap: 10px;
  padding-inline: 10px;
  border-radius: 8px;
  font-size: 14px;
  text-align: start;
}

.source-settings__kinds button:hover {
  background: var(--surface-lift);
}

.source-settings__kinds i {
  display: grid;
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  place-items: center;
  border: 1px solid var(--ink-faint);
  border-radius: 5px;
}

.source-settings__kinds [aria-pressed='true'] i {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--background);
}

.source-settings__kinds span {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.source-settings__kinds [aria-pressed='false'] span {
  color: var(--ink-muted);
}

.source-settings__kinds small {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

@media (max-width: 640px) {
  .source-settings {
    gap: 26px;
  }

  .source-settings__cover {
    padding-inline: 16px;
    border-top: 0;
    font-size: 15.5px;
    font-weight: 500;
  }

  .source-settings__cover strong {
    font-weight: 500;
  }

  .source-settings__episode {
    padding-inline: 16px;
    border-top: 0;
    font-size: 15.5px;
    font-weight: 500;
  }

  .source-settings__all {
    margin-block: -4px;
    font-size: 14px;
    color: var(--ink);
  }

  .source-settings__kinds {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 8px;
    border-top: 0;
  }

  .source-settings__kinds button {
    height: 46px;
    padding-inline: 8px;
    font-size: 15px;
  }
}
</style>
