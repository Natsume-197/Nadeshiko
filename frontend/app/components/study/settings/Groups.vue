<script setup lang="ts">
import { mdiChevronDown } from '@mdi/js';
import { MAX_NEW_PER_DAY, MAX_RETENTION, MIN_RETENTION } from '@brigadasos/nadeshiko-shared/study';
import { type DragAnswer, OPTION_LIMITS } from '@brigadasos/nadeshiko-shared/studyApi';
import { reviewsAhead, type StudyPace, USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import { OUR_DESIGN } from '~/composables/useStudyChoices';
import { dragChoice } from '~/utils/cardDrag';
import { deviceTimeZone, type StudySettings, type StudySettingsPatch } from '~/utils/study';
import { decksAhead, followsRetention } from '~/utils/studyAhead/day';
import type { Deck } from '~/utils/studyDecks';
import { optionsOf } from '~/utils/studyOption';
import type { SettingPart } from '~/utils/studySettingParts';

/** Every setting of the study area, in the groups and the order of Anki. Each one is saved as soon as it changes. The ones
 * that have a sample, are long or are understood together open a window. */
const props = withDefaults(
  defineProps<{
    settings: StudySettings;
    decks: readonly Deck[];
    files: ReturnType<typeof useStudyExport>;
    /** How fast they answer. */
    pace?: StudyPace;
  }>(),
  { pace: () => USUAL_PACE },
);
const emit = defineEmits<{ save: [patch: StudySettingsPatch]; open: [part: SettingPart] }>();

const { t, locale } = useI18n();
const { formatNumber, formatPercent } = useFormat();
const choices = useStudyChoices();
const { orders } = useSourceChoices();
const { isTouch, canVibrate, hasKeys } = useStudyDevice();

const save = (patch: StudySettingsPatch) => emit('save', patch);
const option = optionsOf(props, emit);
const setting = <K extends 'newPerDay' | 'dayStartHour'>(key: K) =>
  computed({ get: () => props.settings[key], set: (value: StudySettings[K]) => save({ [key]: value }) });
const steps = (key: 'learningSteps' | 'relearningSteps') => {
  const now = option(key);
  return computed({
    get: () => choices.stepsKey(now.value),
    set: (value: string) => {
      now.value = choices.readSteps(value);
    },
  });
};
const nameIn = <T,>(list: ReadonlyArray<{ value: T; label: string }>, value: T) => list.find((one) => one.value === value)?.label;

const newPerDay = setting('newPerDay');
const maxReviews = option('maxReviews');
const countFails = option('countFails');
const pauseNewAbove = option('pauseNewAbove');
const hasLimit = computed(() => maxReviews.value > 0 || props.decks.some((deck) => deck.settings.maxReviews));
/** The days that have fewer reviews than the rest, or none. */
const easyDays = computed(() => {
  // A Sunday, which is where they begin to be counted, and a week that begins on Monday.
  const name = new Intl.DateTimeFormat(locale.value, { weekday: 'short', timeZone: 'UTC' });
  const days = [1, 2, 3, 4, 5, 6, 0].filter((day) => (props.settings.options.weekdayLoad[day] ?? 1) < 1);
  if (days.length === 0) return t('study.settings.loadNone');
  return days.map((day) => name.format(Date.UTC(2026, 0, 4 + day))).join(', ');
});

const learningSteps = steps('learningSteps');
const relearningSteps = steps('relearningSteps');
const slipping = computed(() => {
  const { slipAt } = props.settings.options;
  return slipAt > 0 ? t('study.settings.afterMisses', { count: formatNumber(slipAt) }, slipAt) : t('study.settings.off');
});

const newOrder = option('newOrder');
const newPlace = option('newPlace');
const order = option('order');
const pausedWait = option('pausedWait');

/** It moves with the finger, and is saved when that lets go. */
const savedRetention = computed(() => Math.round(props.settings.retention * 100));
const retention = ref(savedRetention.value);
watch(savedRetention, (value) => {
  retention.value = value;
});
const autoFit = option('autoFit');
const ahead = computed(() =>
  reviewsAhead(decksAhead({ ...props.settings, retention: retention.value / 100 }, props.decks)),
);

/** The table with what other goals come to. */
const goals = useId();
const isAsked = ref(false);
const canCompare = computed(() => ahead.value > 0 && followsRetention(props.decks));
const isComparing = computed(() => isAsked.value && canCompare.value);
watch(isComparing, () => {
  // One that was chosen there and not saved goes with it.
  retention.value = savedRetention.value;
});

const look = computed(() => nameIn(choices.designs.value, props.settings.options.template) ?? nameIn(choices.designs.value, OUR_DESIGN));
const shows = computed(() => nameIn(choices.fronts.value, props.settings.options.front));
const sound = computed(() => nameIn(choices.backSounds.value, props.settings.options.backSound));
const scenes = option('scenes');

const buttons = option('buttons');
const BUTTONS = ([2, 4] as const).map((value) => ({ value, label: String(value) }));
const waits = option('waits');
const clock = option('clock');
const swipe = option('swipe');
const swipeMouse = option('swipeMouse');
/** Something this device has moves the card. */
const canDrag = computed(() => (isTouch.value && swipe.value) || (hasKeys.value && swipeMouse.value));
const dragged = (key: 'swipeLeft' | 'swipeRight') => {
  const now = option(key);
  return computed({
    get: () => dragChoice(now.value, buttons.value),
    set: (value: DragAnswer) => {
      now.value = value;
    },
  });
};
const swipeLeft = dragged('swipeLeft');
const swipeRight = dragged('swipeRight');
const vibrate = option('vibrate');
const breaks = computed(() => {
  const { restEvery } = props.settings.options;
  return restEvery > 0 ? t('study.settings.breakEvery', { count: formatNumber(restEvery) }) : t('study.settings.noBreaks');
});

const calendar = option('calendar');
const forecast = option('forecast');
const dayStartHour = setting('dayStartHour');
/** Empty is the one of the device, wherever they are. */
const timeZone = computed({
  get: () => (props.settings.options.autoTimeZone ? '' : props.settings.timeZone),
  set: (zone: string) => save({ options: { autoTimeZone: zone === '' }, timeZone: zone || deviceTimeZone() }),
});
const zones = computed(() => {
  const { timeZone: now } = props.settings;
  const all = Intl.supportedValuesOf?.('timeZone') ?? [];
  return [
    { value: '', label: t('study.settings.thisDevice') },
    ...(all.includes(now) ? all : [now, ...all]).map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') })),
  ];
});
const saving = computed(() => {
  const { working, words, total } = props.files;
  return working.value ? formatPercent(Math.floor((words.value * 100) / Math.max(1, total.value)) / 100) : undefined;
});

const addon = useAnkiAddon();
const { here, load: loadFiles } = useStudyFiles();
onMounted(() => {
  void addon.ensure();
  void loadFiles();
});
const hasAnki = computed(() => Boolean(addon.place) || addon.isLinked.value || Boolean(here.value?.files));
const anki = computed(() => {
  if (!addon.known.value) return undefined;
  return t(addon.isLinked.value ? 'study.settings.connected' : 'study.settings.notConnected');
});
</script>

<template>
  <div class="settings">
    <StudyGroup page :title="t('study.settings.limits')">
      <StudySettingsRow of="newPerDay" :name="t('study.settings.newPerDay')">
        <StudyStepper v-model="newPerDay" :label="t('study.settings.newPerDay')" :min="0" :max="MAX_NEW_PER_DAY" :step="5" data-testid="study-set-new" />
      </StudySettingsRow>
      <StudySettingsRow of="maxReviews" :name="t('study.settings.maxReviews')">
        <StudySelectOther v-model="maxReviews" :options="choices.maxReviews(maxReviews)" :name="t('study.settings.maxReviews')" :read="choices.typedCount(OPTION_LIMITS.maxReviews)" test-id="study-set-max" />
      </StudySettingsRow>
      <StudySettingsRow v-if="hasLimit" :name="t('study.settings.countFails')">
        <StudySwitch v-model="countFails" :label="t('study.settings.countFails')" data-testid="study-set-count-fails" />
      </StudySettingsRow>
      <StudySettingsRow of="pauseNewAbove" :name="t('study.settings.pauseNew')">
        <StudySelectOther v-model="pauseNewAbove" :options="choices.pauses(pauseNewAbove)" :name="t('study.settings.pauseNew')" :read="choices.typedCount(OPTION_LIMITS.pauseNewAbove)" test-id="study-set-pause" />
      </StudySettingsRow>
      <StudySettingsDoor :name="t('study.settings.weekdays')" :value="easyDays" data-testid="study-open-days" @click="emit('open', 'days')" />
    </StudyGroup>

    <StudyGroup page :title="t('study.settings.learning')">
      <StudySettingsRow of="learningSteps" :name="t('study.settings.learningSteps')">
        <StudySelectOther v-model="learningSteps" :options="choices.newSteps(settings.options.learningSteps)" :name="t('study.settings.learningSteps')" :read="choices.typedSteps" :unit="choices.unitName('minute')" test-id="study-set-steps" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.relearningSteps')">
        <StudySelectOther v-model="relearningSteps" :options="choices.againSteps(settings.options.relearningSteps)" :name="t('study.settings.relearningSteps')" :read="choices.typedSteps" :unit="choices.unitName('minute')" test-id="study-set-relearning" />
      </StudySettingsRow>
      <StudySettingsDoor :name="t('study.settings.slipping')" :value="slipping" data-testid="study-open-slipping" @click="emit('open', 'slipping')" />
    </StudyGroup>

    <StudyGroup page :title="t('study.settings.orders')">
      <StudySettingsRow of="newOrder" :name="t('study.settings.newOrder')">
        <StudySelect v-model="newOrder" :options="orders" :name="t('study.settings.newOrder')" test-id="study-set-new-order" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.newPlace')">
        <StudySelect v-model="newPlace" :options="choices.newPlaces.value" :name="t('study.settings.newPlace')" test-id="study-set-new-place" />
      </StudySettingsRow>
      <StudySettingsRow of="order" :name="t('study.settings.order')">
        <StudySelect v-model="order" :options="choices.reviewOrders.value" :name="t('study.settings.order')" test-id="study-set-order" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.pausedWait')">
        <StudySwitch v-model="pausedWait" :label="t('study.settings.pausedWait')" data-testid="study-set-paused-wait" />
      </StudySettingsRow>
    </StudyGroup>

    <StudyGroup page :title="t('study.settings.memory')">
      <StudySettingsRow of="retention" :name="t('study.settings.retention')" class="settings__retention">
        <strong>{{ formatPercent(retention / 100) }}</strong>
        <template #under>
          <StudySlider
            v-model="retention"
            :label="t('study.settings.retention')"
            :min="MIN_RETENTION * 100"
            :max="MAX_RETENTION * 100"
            :text="formatPercent(retention / 100)"
            data-testid="study-set-retention"
            @done="save({ retention: $event / 100 })"
          />
          <div v-if="ahead > 0" class="settings__ahead">
            <p data-testid="study-set-ahead">{{ t('study.settings.perDay', { count: formatNumber(ahead) }, ahead) }}</p>
            <button v-if="canCompare" type="button" :aria-expanded="isComparing" :aria-controls="isComparing ? goals : undefined" data-testid="study-set-compare" @click="isAsked = !isAsked">
              {{ t('study.settings.compare.open') }}<UiBaseIcon :path="mdiChevronDown" w="w-[18px]" h="h-[18px]" :size="18" />
            </button>
          </div>
          <StudySettingsGoals v-if="isComparing" :id="goals" v-model="retention" :settings="settings" :decks="decks" :pace="pace" @save="save({ retention: retention / 100 })" />
        </template>
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.memory.name')">
        <StudySwitch v-model="autoFit" :label="t('study.memory.name')" data-testid="study-set-memory" />
      </StudySettingsRow>
      <StudySettingsDoor :name="t('study.settings.advanced')" data-testid="study-open-advanced" @click="emit('open', 'advanced')" />
    </StudyGroup>

    <StudyGroup page :title="t('study.settings.cards')">
      <StudySettingsDoor :name="t('study.settings.design')" :value="look" data-testid="study-open-look" @click="emit('open', 'look')" />
      <StudySettingsDoor :name="t('study.settings.shows')" :value="shows" data-testid="study-open-shows" @click="emit('open', 'shows')" />
      <StudySettingsDoor :name="t('study.settings.sound')" :value="sound" data-testid="study-open-sound" @click="emit('open', 'sound')" />
      <StudySettingsRow :name="t('study.settings.scenes')">
        <StudySelect v-model="scenes" :options="choices.scenes.value" :name="t('study.settings.scenes')" test-id="study-set-scenes" />
      </StudySettingsRow>
    </StudyGroup>

    <StudyGroup page :title="t('study.settings.session')">
      <StudySettingsRow :name="t('study.settings.buttons')">
        <StudySegments v-model="buttons" :options="BUTTONS" :label="t('study.settings.buttons')" test-id="study-set-buttons" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.waits')">
        <StudySwitch v-model="waits" :label="t('study.settings.waits')" data-testid="study-set-waits" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.clock')">
        <StudySwitch v-model="clock" :label="t('study.settings.clock')" data-testid="study-set-clock" />
      </StudySettingsRow>
      <StudySettingsRow v-if="isTouch" :name="t('study.settings.swipe')">
        <StudySwitch v-model="swipe" :label="t('study.settings.swipe')" data-testid="study-set-swipe" />
      </StudySettingsRow>
      <StudySettingsRow v-if="hasKeys" :name="t('study.settings.swipeMouse')">
        <StudySwitch v-model="swipeMouse" :label="t('study.settings.swipeMouse')" data-testid="study-set-swipe-mouse" />
      </StudySettingsRow>
      <template v-if="canDrag">
        <StudySettingsRow :name="t('study.settings.swipeLeft')">
          <StudySelect v-model="swipeLeft" :options="choices.dragAnswers(buttons)" :name="t('study.settings.swipeLeft')" test-id="study-set-swipe-left" />
        </StudySettingsRow>
        <StudySettingsRow :name="t('study.settings.swipeRight')">
          <StudySelect v-model="swipeRight" :options="choices.dragAnswers(buttons)" :name="t('study.settings.swipeRight')" test-id="study-set-swipe-right" />
        </StudySettingsRow>
      </template>
      <StudySettingsRow v-if="canVibrate" :name="t('study.settings.vibrate')">
        <StudySwitch v-model="vibrate" :label="t('study.settings.vibrate')" data-testid="study-set-vibrate" />
      </StudySettingsRow>
      <StudySettingsDoor :name="t('study.settings.breaks')" :value="breaks" data-testid="study-open-breaks" @click="emit('open', 'breaks')" />
      <StudySettingsDoor v-if="hasKeys" :name="t('study.settings.keys')" data-testid="study-open-keys" @click="emit('open', 'keys')" />
    </StudyGroup>

    <StudyGroup page :title="t('study.settings.general')">
      <StudySettingsRow :name="t('study.settings.calendar')">
        <StudySwitch v-model="calendar" :label="t('study.settings.calendar')" data-testid="study-set-calendar" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.forecast')">
        <StudySwitch v-model="forecast" :label="t('study.settings.forecast')" data-testid="study-set-forecast" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.dayStart')">
        <StudySelect v-model="dayStartHour" :options="choices.dayStarts(dayStartHour)" :name="t('study.settings.dayStart')" test-id="study-set-day-start" />
      </StudySettingsRow>
      <StudySettingsRow :name="t('study.settings.timeZone')">
        <StudySelect v-model="timeZone" :options="zones" :name="t('study.settings.timeZone')" test-id="study-set-zone" />
      </StudySettingsRow>
      <StudySettingsReminder :settings="settings" @save="save" />
      <StudySettingsOffline />
      <StudySettingsDoor :name="t('study.export.title')" :value="saving" data-testid="study-open-data" @click="emit('open', 'data')" />
    </StudyGroup>

    <StudyGroup v-if="hasAnki" page :title="t('study.settings.integrations')">
      <StudySettingsDoor name="Anki" :value="anki" data-testid="study-open-anki" @click="emit('open', 'anki')" />
    </StudyGroup>
  </div>
</template>

<style scoped>
.settings {
  display: grid;
  gap: 20px;
}

.settings__retention.settings__retention {
  padding-block: 14px 16px;
}

.settings__retention :deep(.study-line__row) {
  min-height: 0;
  margin-bottom: 12px;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.settings__retention strong {
  flex-shrink: 0;
  font-weight: 600;
}

.settings__ahead {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 16px;
  margin-top: 10px;
  font-size: 14px;
  line-height: 20px;
  color: var(--study-due);
}

.settings__ahead button {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  color: var(--ink-muted);
}

.settings__ahead button:hover {
  color: var(--ink);
}

/* Room for a finger. */
.settings__ahead button::after {
  position: absolute;
  inset: -10px;
  content: '';
}

.settings__ahead button > * {
  transition: transform 150ms ease;
}

.settings__ahead button[aria-expanded='true'] > * {
  transform: rotate(180deg);
}

@media (max-width: 640px) {
  .settings {
    gap: 26px;
  }

  .settings__retention.settings__retention {
    padding-block: 16px 18px;
  }

  /* At the end of a line, and not across the page. */
  .settings .segments {
    padding: 3px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: none;
  }

  .settings .segments > :deep(label) {
    height: 28px;
    padding-inline: 12px;
    border-radius: 6px;
    font-size: 13px;
  }
}
</style>
