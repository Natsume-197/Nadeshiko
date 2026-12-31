<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';
import { MAX_RETENTION, MIN_RETENTION } from '@brigadasos/nadeshiko-shared/study';
import { OPTION_LIMITS, profileOf } from '@brigadasos/nadeshiko-shared/studyApi';
import type { DeckSettings, DeckSettingsPatch, StudySettings } from '~/utils/study';
import { type Deck, isAsInAnki, isOnlyAnki } from '~/utils/studyDecks';
import { AS_IN_ANKI, type DeckSettingValue, isOwnWay, isSameSetting, USUAL_PROFILE, usualOf } from '~/utils/studyOption';

/** What a deck does its own way. The rest is as in the settings, and each thing that is not can go back to that. */
const props = defineProps<{ deck: Deck; settings: StudySettings }>();
const emit = defineEmits<{ save: [change: DeckSettingsPatch] }>();

type Key = keyof DeckSettings;
type Of<K extends Key> = DeckSettingValue<K>;

const { t } = useI18n();
const localePath = useLocalePath();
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
/** More than the whole day has would change nothing. One that was chosen before stays until they lower it. */
const mostNew = computed(() => Math.max(general.value.newPerDay, newPerDay.value));
const maxReviews = own('maxReviews');
const pauseNewAbove = own('pauseNewAbove');
const slipPause = own('slipPause');
const newOrder = own('newOrder');
const order = own('order');
/** How its cards are. One whose profile is gone goes as usual. */
const profile = computed({
  get() {
    if (isAsInAnki(props.deck)) return AS_IN_ANKI;
    return profileOf(props.settings.options, props.deck.settings.profile)?.id ?? USUAL_PROFILE;
  },
  set(id: number) {
    if (!props.deck.looks) return set('profile', id);
    const isUsual = id === USUAL_PROFILE;
    emit('save', id === AS_IN_ANKI ? { asInAnki: null } : { asInAnki: false, profile: isUsual ? null : id });
  },
});
const profiles = computed(() => [
  ...(props.deck.looks ? [{ value: AS_IN_ANKI, label: t('study.card.asInAnki') }] : []),
  { value: USUAL_PROFILE, label: t('study.card.usual') },
  ...(props.settings.options.profiles ?? []).map(({ id, name }) => ({ value: id, label: name })),
]);
/** The one that its settings open with. */
const looked = useLookedProfile();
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
const usual = computed((): Record<Exclude<Key, 'profile' | 'asInAnki'>, string> => {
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
  };
});
const isOwn = (key: Key) => isOwnWay(props.deck.settings, general.value, key);
</script>

<template>
  <div class="deck-settings">
    <template v-if="!isOnlyAnki(deck)">
      <StudyGroup :title="t('study.settings.limits')">
        <StudyLine :name="t('study.settings.newPerDay')" :about="t('study.settings.newPerDayDeck', { count: usual.newPerDay })">
          <template v-if="isOwn('newPerDay')" #note><StudyDefault :value="usual.newPerDay" @back="set('newPerDay', null)" /></template>
          <StudyStepper v-model="newPerDay" :label="t('study.settings.newPerDay')" :min="0" :max="mostNew" :step="5" data-testid="study-deck-new" />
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
        <StudyLine :name="t('study.card.profile')">
          <template v-if="profile !== AS_IN_ANKI" #note>
            <NuxtLink :to="localePath('/study/settings#card')" class="deck-settings__profile" data-testid="study-deck-profile-change" @click="looked = profile">
              {{ t('study.card.change') }}<UiBaseIcon :path="mdiChevronRight" w="w-[15px]" h="h-[15px]" :size="15" />
            </NuxtLink>
          </template>
          <StudySelect v-model="profile" :options="profiles" :name="t('study.card.profile')" test-id="study-deck-profile" />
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

.deck-settings__profile {
  position: relative;
  display: flex;
  width: fit-content;
  align-items: center;
  gap: 2px;
  font-size: 13px;
  font-weight: 400;
  line-height: 20px;
  color: var(--ink-muted);
}

.deck-settings__profile:hover {
  color: var(--ink);
}

/* Room for a finger, without pushing the lines apart. */
.deck-settings__profile::after {
  position: absolute;
  inset: -4px -10px -12px;
  content: '';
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
