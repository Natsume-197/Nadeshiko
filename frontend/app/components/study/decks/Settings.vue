<script setup lang="ts">
import { MAX_NEW_PER_DAY, MAX_RETENTION, MIN_RETENTION } from '@brigadasos/nadeshiko-shared/study';
import { OPTION_LIMITS } from '@brigadasos/nadeshiko-shared/studyApi';
import { OUR_DESIGN } from '~/composables/useStudyChoices';
import type { DeckSettings, DeckSettingsPatch, StudySettings } from '~/utils/study';
import type { Deck } from '~/utils/studyDecks';
import { type DeckSettingValue, isOwnWay, isSameSetting, usualOf } from '~/utils/studyOption';

/** What a deck does its own way. The rest is as in the settings, and each thing that is not can go back to that. */
const props = defineProps<{ deck: Deck; settings: StudySettings }>();
const emit = defineEmits<{ save: [change: DeckSettingsPatch] }>();

type Key = keyof DeckSettings;
type Of<K extends Key> = DeckSettingValue<K>;

const { t } = useI18n();
const { formatNumber, formatPercent } = useFormat();
const choices = useStudyChoices();
const { orders } = useSourceChoices();

const general = computed(() => usualOf(props.settings));
const nowOf = <K extends Key>(key: K): Of<K> => (props.deck.settings[key] as Of<K> | undefined) ?? general.value[key];
/** The same as in the settings follows them from then on. */
const set = <K extends Key>(key: K, value: Of<K> | null) =>
  emit('save', { [key]: value === null || isSameSetting(value, general.value[key]) ? null : value });
const own = <K extends Key>(key: K) =>
  computed({ get: () => nowOf(key), set: (value: Of<K>) => set(key, value) });

const newPerDay = own('newPerDay');
const maxReviews = own('maxReviews');
const pauseNewAbove = own('pauseNewAbove');
const slipPause = own('slipPause');
const newOrder = own('newOrder');
const order = own('order');
const backSound = own('backSound');
const hideTranslation = own('hideTranslation');
const picture = own('picture');
const designs = computed(() => choices.designs.value);
const template = computed({
  get: () => (designs.value.some(({ value }) => value === nowOf('template')) ? nowOf('template') : OUR_DESIGN),
  set: (value: string) => set('template', value),
});
/** Our own design always has the sentence. */
const isOurs = computed(() => template.value === OUR_DESIGN);
const fronts = computed(() => (isOurs.value ? choices.ourFronts.value : choices.fronts.value));
const frontOf = (value: Of<'front'>) => (isOurs.value && value !== 'sentence' ? 'both' : value);
const front = computed({
  get: () => frontOf(nowOf('front')),
  // What our design shows the same is no choice of the deck.
  set: (value) => set('front', value === frontOf(general.value.front) ? null : value),
});
const steps = computed({
  get: () => choices.stepsKey(nowOf('learningSteps')),
  set: (key: string) => set('learningSteps', choices.readSteps(key)),
});
/** It moves with the finger, and is saved when that lets go. */
const retention = ref(Math.round(nowOf('retention') * 100));
watch(
  () => nowOf('retention'),
  (value) => {
    retention.value = Math.round(value * 100);
  },
);

const nameIn = <T,>(list: ReadonlyArray<{ value: T; label: string }>, value: T) =>
  list.find((one) => one.value === value)?.label ?? '';
/** What each thing would be again. */
const usual = computed((): Record<Key, string> => {
  const now = general.value;
  const onOff = (isOn: boolean) => t(isOn ? 'study.settings.on' : 'study.settings.off');
  return {
    newPerDay: formatNumber(now.newPerDay),
    retention: formatPercent(now.retention),
    maxReviews: nameIn(choices.maxReviews(now.maxReviews), now.maxReviews),
    pauseNewAbove: nameIn(choices.pauses(now.pauseNewAbove), now.pauseNewAbove),
    learningSteps: choices.stepsText(now.learningSteps),
    slipPause: onOff(now.slipPause),
    newOrder: nameIn(orders.value, now.newOrder),
    order: nameIn(choices.reviewOrders.value, now.order),
    template: nameIn(designs.value, now.template) || 'Nadeshiko',
    front: nameIn(fronts.value, frontOf(now.front)),
    backSound: nameIn(choices.backSounds.value, now.backSound),
    hideTranslation: onOff(now.hideTranslation),
    picture: nameIn(choices.pictures.value, now.picture),
  };
});
const isOwn = (key: Key) => isOwnWay(props.deck.settings, general.value, key);

/** Its cards are the ones of their Anki, which says how they look and how many a day has. */
const isOnlyAnki = computed(() => props.deck.anki !== null && props.deck.sources.length === 0 && props.deck.cards === 0);
</script>

<template>
  <div class="deck-settings">
    <template v-if="!isOnlyAnki">
      <StudyGroup :title="t('study.settings.limits')">
        <StudyLine :name="t('study.settings.newPerDay')">
          <template v-if="isOwn('newPerDay')" #note><StudyDefault :value="usual.newPerDay" @back="set('newPerDay', null)" /></template>
          <StudyStepper v-model="newPerDay" :label="t('study.settings.newPerDay')" :min="0" :max="MAX_NEW_PER_DAY" :step="5" data-testid="study-deck-new" />
        </StudyLine>
        <StudyLine :name="t('study.settings.maxReviews')">
          <template v-if="isOwn('maxReviews')" #note><StudyDefault :value="usual.maxReviews" @back="set('maxReviews', null)" /></template>
          <StudySelectOther v-model="maxReviews" :options="choices.maxReviews(maxReviews)" :read="choices.typedCount(OPTION_LIMITS.maxReviews)" :name="t('study.settings.maxReviews')" test-id="study-deck-max" />
        </StudyLine>
        <StudyLine :name="t('study.settings.pauseNew')">
          <template v-if="isOwn('pauseNewAbove')" #note><StudyDefault :value="usual.pauseNewAbove" @back="set('pauseNewAbove', null)" /></template>
          <StudySelectOther v-model="pauseNewAbove" :options="choices.pauses(pauseNewAbove)" :read="choices.typedCount(OPTION_LIMITS.pauseNewAbove)" :name="t('study.settings.pauseNew')" test-id="study-deck-pause" />
        </StudyLine>
      </StudyGroup>
      <StudyGroup :title="t('study.settings.learning')">
        <StudyLine :name="t('study.settings.learningSteps')">
          <template v-if="isOwn('learningSteps')" #note><StudyDefault :value="usual.learningSteps" @back="set('learningSteps', null)" /></template>
          <StudySelectOther v-model="steps" :options="choices.newSteps(nowOf('learningSteps'))" :read="choices.typedSteps" :unit="choices.unitName('minute')" :name="t('study.settings.learningSteps')" test-id="study-deck-steps" />
        </StudyLine>
        <StudyLine :name="t('study.settings.slipPause')">
          <template v-if="isOwn('slipPause')" #note><StudyDefault :value="usual.slipPause" @back="set('slipPause', null)" /></template>
          <StudySwitch v-model="slipPause" :label="t('study.settings.slipPause')" data-testid="study-deck-slip" />
        </StudyLine>
      </StudyGroup>
      <StudyGroup :title="t('study.settings.orders')">
        <StudyLine :name="t('study.settings.newOrder')">
          <template v-if="isOwn('newOrder')" #note><StudyDefault :value="usual.newOrder" @back="set('newOrder', null)" /></template>
          <StudySelect v-model="newOrder" :options="orders" :name="t('study.settings.newOrder')" test-id="study-deck-new-order" />
        </StudyLine>
        <StudyLine :name="t('study.settings.order')">
          <template v-if="isOwn('order')" #note><StudyDefault :value="usual.order" @back="set('order', null)" /></template>
          <StudySelect v-model="order" :options="choices.reviewOrders.value" :name="t('study.settings.order')" test-id="study-deck-order" />
        </StudyLine>
      </StudyGroup>
      <StudyGroup :title="t('study.settings.memory')">
        <div class="deck-settings__memory">
          <p><span>{{ t('study.settings.retention') }}</span><strong>{{ formatPercent(retention / 100) }}</strong></p>
          <StudySlider
            v-model="retention"
            :label="t('study.settings.retention')"
            :min="MIN_RETENTION * 100"
            :max="MAX_RETENTION * 100"
            :text="formatPercent(retention / 100)"
            data-testid="study-deck-retention"
            @done="set('retention', $event / 100)"
          />
          <StudyDefault v-if="isOwn('retention')" :value="usual.retention" class="deck-settings__back" @back="set('retention', null)" />
        </div>
      </StudyGroup>
      <StudyGroup :title="t('study.settings.cards')">
        <StudyLine v-if="designs.length > 1" :name="t('study.settings.design')">
          <template v-if="isOwn('template')" #note><StudyDefault :value="usual.template" @back="set('template', null)" /></template>
          <StudySelect v-model="template" :options="designs" :name="t('study.settings.design')" test-id="study-deck-design" />
        </StudyLine>
        <StudyLine :name="t('study.settings.front')">
          <template v-if="isOwn('front')" #note><StudyDefault :value="usual.front" @back="set('front', null)" /></template>
          <StudySelect v-model="front" :options="fronts" :name="t('study.settings.front')" test-id="study-deck-front" />
        </StudyLine>
        <StudyLine :name="t('study.settings.backSound')">
          <template v-if="isOwn('backSound')" #note><StudyDefault :value="usual.backSound" @back="set('backSound', null)" /></template>
          <StudySelect v-model="backSound" :options="choices.backSounds.value" :name="t('study.settings.backSound')" test-id="study-deck-sound" />
        </StudyLine>
        <StudyLine :name="t('study.settings.hideTranslation')">
          <template v-if="isOwn('hideTranslation')" #note><StudyDefault :value="usual.hideTranslation" @back="set('hideTranslation', null)" /></template>
          <StudySwitch v-model="hideTranslation" :label="t('study.settings.hideTranslation')" data-testid="study-deck-translation" />
        </StudyLine>
        <StudyLine v-if="template === OUR_DESIGN" :name="t('study.settings.picture')">
          <template v-if="isOwn('picture')" #note><StudyDefault :value="usual.picture" @back="set('picture', null)" /></template>
          <StudySelect v-model="picture" :options="choices.pictures.value" :name="t('study.settings.picture')" test-id="study-deck-picture" />
        </StudyLine>
      </StudyGroup>
    </template>
    <StudyDecksInStep v-if="deck.anki !== null" :deck="deck" />
  </div>
</template>

<style scoped>
.deck-settings {
  display: grid;
  gap: 12px;
}

.deck-settings__memory {
  padding: 14px 20px 20px;
  border-top: 1px solid var(--study-line);
  font-size: 15px;
  font-weight: 600;
}

.deck-settings__memory p {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 13px;
}

.deck-settings__memory strong {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.deck-settings__back {
  margin-top: 11px;
}

@media (max-width: 640px) {
  .deck-settings {
    gap: 26px;
  }

  .deck-settings__memory {
    padding-inline: 16px;
    border-top: 0;
    font-size: 15.5px;
    font-weight: 500;
  }

  .deck-settings__memory strong {
    font-weight: 500;
  }
}
</style>
