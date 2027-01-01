<script setup lang="ts">
import { mdiArrowLeft, mdiClose } from '@mdi/js';
import { DEFAULT_NEW_PER_DAY, DEFAULT_TEMPLATE } from '@brigadasos/nadeshiko-shared/study';
import { USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import { CARD_TEMPLATES, type CardTemplateId } from '#shared/utils/cardTemplates';
import { OUR_DESIGN } from '~/composables/useStudyChoices';
import type { StudySettings, StudySettingsPatch } from '~/utils/study';
import { askDay, decksAhead } from '~/utils/studyAhead/day';

/** The first steps, on all the page, as a review: how this works, what a deck is, what can be done with a card, how
 * many new words a day and how the cards look. */
const props = defineProps<{ settings: StudySettings }>();
const emit = defineEmits<{ save: [patch: StudySettingsPatch]; close: [] }>();

const PACES = [5, 10, 20];
/** Each one says what the days are like, and nothing of who chooses it. */
const NOTES: Readonly<Record<number, string>> = { 5: 'calm', [DEFAULT_NEW_PER_DAY]: 'recommended', 20: 'intense' };

const { t } = useI18n();
const { formatNumber } = useFormat();
const isPhone = usePhone();
const { folder, offered, templateOf } = useCardTemplates();

/** Without the designs of the community there is nothing to choose, and whoever has ours chose it in the settings. */
const choosesDesign = offered.length > 0 && props.settings.options.template !== OUR_DESIGN;
const steps = ['how', 'decks', 'card', 'pace', ...(choosesDesign ? (['design'] as const) : [])] as const;
type Step = (typeof steps)[number];
/** On a phone, how it works is told as in a review: one card at a time, each on a screen. */
const isInThree = (step: Step) => isPhone.value && step === 'how';
const screens = computed(() =>
  steps.flatMap((step) => (isInThree(step) ? [0, 1, 2] : [0]).map((card) => ({ step, card }))),
);
const now = ref<{ step: Step; card: number }>({ step: 'how', card: 0 });
const step = computed(() => now.value.step);
/** The one of the three that is told, or all of them. */
const only = computed(() => (isInThree(step.value) ? now.value.card : undefined));
// A phone that is turned has no longer a screen for each card.
const at = computed(() =>
  Math.max(
    screens.value.findIndex((one) => one.step === step.value && one.card === now.value.card),
    screens.value.findIndex((one) => one.step === step.value),
  ),
);
function go(by: 1 | -1) {
  now.value = screens.value[at.value + by] ?? now.value;
}
/** What some of them say under their title. */
const about = computed(() => {
  if (step.value === 'how' && !isPhone.value) return t('study.firstSteps.howAbout');
  if (step.value === 'card') return t('study.firstSteps.cardAbout');
  return step.value === 'pace' ? t('study.firstSteps.paceAbout') : null;
});
const isLast = computed(() => at.value === screens.value.length - 1);
/** The card needs all of a phone: the title and the button go at the top, and nothing else is said. */
const isTight = computed(() => isPhone.value && step.value === 'design');

const pace = ref(props.settings.newPerDay);
const design = ref<CardTemplateId>(templateOf(props.settings.options.template) ?? DEFAULT_TEMPLATE);

// What had the focus goes away with its step, and the next one begins at its title.
const heading = useTemplateRef<HTMLElement>('heading');
const designHeading = useTemplateRef<HTMLElement>('designHeading');
const focusTitle = () => (heading.value ?? designHeading.value)?.focus({ preventScroll: true });
const body = useTemplateRef<HTMLElement>('body');
onMounted(focusTitle);
watch(
  step,
  () => {
    if (body.value) body.value.scrollTop = 0;
    focusTitle();
  },
  { flush: 'post' },
);

/** The amount they have now is one of them, though it is not a usual one. */
const paces = computed(() => [...new Set([...PACES, props.settings.newPerDay])].sort((a, b) => a - b));
/** How each amount goes once its reviews have arrived. */
const days = useDaysAhead(
  () =>
    new Map(
      paces.value.map((newPerDay) => [newPerDay, askDay(decksAhead({ ...props.settings, newPerDay }, []), USUAL_PACE)]),
    ),
);
const minutesOf = (amount: number) => {
  const minutes = days.get(amount)?.day.minutes;
  return minutes === undefined ? undefined : t('study.firstSteps.minutes', { count: formatNumber(minutes) }, minutes);
};

const noteOf = (amount: number) => {
  const note = NOTES[amount];
  return note && t(`study.firstSteps.${note}`);
};

/** The usual one goes first. Ours is among the settings. */
const templates = (choosesDesign ? [...offered] : []).sort(
  (a, b) => Number(b === DEFAULT_TEMPLATE) - Number(a === DEFAULT_TEMPLATE),
);
/** One that only takes long is shown once it is drawn. */
const failed = ref<readonly string[]>([]);
const isFailed = computed(() => failed.value.includes(design.value));
const credit = computed(() => {
  const id = templates.find((one) => one === design.value);
  return id && { ...CARD_TEMPLATES[id], terms: `${folder(id)}LICENSE.txt` };
});

function next() {
  if (!isLast.value) {
    go(1);
    return;
  }
  const { newPerDay, options } = props.settings;
  const isOther = choosesDesign && design.value !== options.template;
  emit('save', {
    ...(pace.value === newPerDay ? {} : { newPerDay: pace.value }),
    options: { introduced: true, ...(isOther ? { template: design.value } : {}) },
  });
  emit('close');
}
</script>

<template>
  <section id="first-steps" class="steps-page" :aria-label="t('study.firstSteps.title')" :class="{ 'is-tight': isTight }" data-testid="study-first-steps" :data-step="step">
    <header class="steps-page__head">
      <button v-if="at > 0" type="button" class="nd-study-icon" :aria-label="t('study.window.back')" :title="t('study.window.back')" data-testid="study-first-back" @click="go(-1)">
        <UiBaseIcon :path="mdiArrowLeft" w="w-5" h="h-5" :size="20" />
      </button>
      <h1 v-if="isTight" ref="designHeading" tabindex="-1">{{ t('study.firstSteps.design') }}</h1>
      <div v-else class="steps-page__progress" role="progressbar" :aria-label="t('study.review.progress')" :aria-valuenow="at + 1" aria-valuemin="0" :aria-valuemax="screens.length">
        <i :style="{ width: `${((at + 1) / screens.length) * 100}%` }" />
      </div>
      <button v-if="isTight" type="button" class="nd-btn-accent" data-testid="study-first-next" @click="next">{{ t('study.firstSteps.done') }}</button>
      <button v-else type="button" class="nd-study-icon" :aria-label="t('study.close')" :title="t('study.close')" data-testid="study-first-close" @click="emit('close')">
        <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" :size="20" />
      </button>
    </header>
    <div ref="body" class="steps-page__body">
      <div class="first-steps" :class="{ 'is-wide': step === 'design' }">
        <div v-if="step !== 'design'" class="first-steps__title">
          <h1 ref="heading" tabindex="-1">{{ t(`study.firstSteps.${step}`) }}</h1>
          <p v-if="about">{{ about }}</p>
        </div>
        <StudyHomeHowItWorks v-if="step === 'how'" :settings="settings" :only="only" />
        <StudyHomeHowDecksWork v-if="step === 'decks'" />
        <StudyHomeHowCardsChange v-if="step === 'card'" />
        <section v-if="step === 'pace'" class="first-steps__pace">
          <StudyRadio v-for="amount in paces" :key="amount" group="nd-study-first-pace" :title="t('study.firstSteps.words', { count: formatNumber(amount) }, amount)" :about="minutesOf(amount)" :note="noteOf(amount)" :recommended="amount === DEFAULT_NEW_PER_DAY" :chosen="pace === amount" tall :data-testid="`study-first-pace-${amount}`" @choose="pace = amount" />
        </section>
        <!-- Drawn from the first step on: the designs of the community come from another site, and nobody waits for them. -->
        <section v-if="templates.length > 0" class="first-steps__design" :class="{ 'is-ahead': step !== 'design' }" :inert="step !== 'design' || undefined">
          <StudyHomeTryDesign :design="design" :templates="templates" :settings="settings" @failed="(designs: readonly string[]) => (failed = designs)">
            <template #title>
              <h1 v-if="step === 'design' && !isPhone" ref="designHeading" tabindex="-1">{{ t('study.firstSteps.design') }}</h1>
            </template>
            <div class="first-steps__names" role="radiogroup" :aria-label="t('study.settings.design')">
              <label v-for="id in templates" :key="id" :class="{ 'is-on': design === id }">
                <input v-model="design" type="radio" name="nd-study-first-design" :value="id" class="sr-only" :data-testid="`study-first-design-${id}`" />{{ CARD_TEMPLATES[id].name }}
              </label>
            </div>
          </StudyHomeTryDesign>
        </section>
      </div>
    </div>
    <footer class="steps-page__foot">
      <template v-if="step === 'design'">
        <p v-if="isFailed" class="first-steps__credit" role="status">{{ t('study.settings.designFailed') }}</p>
        <!-- In one line, where there is little room. -->
        <p v-else-if="credit && isPhone" class="first-steps__credit" data-testid="study-first-credit">
          {{ credit.name }} {{ credit.version }} · <a :href="credit.terms" target="_blank" rel="noopener noreferrer">{{ credit.license }}</a> · <a :href="credit.project" target="_blank" rel="noopener noreferrer">{{ t('study.settings.designProject') }}</a>
        </p>
        <p v-else-if="credit" class="first-steps__credit"><span data-testid="study-first-credit">
          <i18n-t keypath="study.settings.designCredit" tag="span" scope="global">
            <template #name>{{ credit.name }}</template>
            <template #version>{{ credit.version }}</template>
            <template #license><a :href="credit.terms" target="_blank" rel="noopener noreferrer">{{ credit.license }}</a></template>
          </i18n-t>{{ ' ' }}<a :href="credit.project" target="_blank" rel="noopener noreferrer">{{ t('study.settings.designProject') }}</a></span>
        </p>
      </template>
      <button v-if="!isTight" type="button" class="nd-btn-accent" data-testid="study-first-next" @click="next">{{ t(isLast ? 'study.firstSteps.done' : 'study.new.next') }}</button>
    </footer>
  </section>
</template>

<style scoped>
.steps-page {
  --progress-color: var(--study-due);
  /* Its line goes from side to side, and the rest keeps to the middle. */
  --side: max(24px, (100% - 1152px) / 2);
  display: flex;
  height: 100%;
  flex-direction: column;
  color: var(--ink);
}

.steps-page__head {
  display: flex;
  min-height: 56px;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  padding: 8px var(--side);
}

.steps-page__progress {
  overflow: hidden;
  height: 6px;
  flex: 1;
  border-radius: 999px;
  background: var(--surface-hover);
}

.steps-page__progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 0.2s ease-out;
}

.steps-page h1 {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
}

.steps-page h1:focus {
  outline: none;
}

.steps-page__body {
  display: flex;
  min-height: 0;
  flex: 1;
  padding: 4px var(--side) 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.steps-page__foot {
  display: flex;
  min-height: 64px;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 11px var(--side);
  border-top: 1px solid var(--study-line);
}

.steps-page__foot .nd-btn-accent {
  min-width: 112px;
  height: 40px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
}

/* In the middle, while it fits. */
.first-steps {
  position: relative;
  width: 100%;
  margin: auto;
}

.first-steps__title {
  margin-bottom: clamp(20px, 5dvh, 52px);
  text-align: center;
  text-wrap: balance;
}

.first-steps__title h1 {
  font-size: clamp(26px, 4.4dvh, 38px);
}

.first-steps__title p {
  margin-top: 8px;
  font-size: 16px;
  line-height: 24px;
  color: var(--ink-muted);
}

.first-steps__pace {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  gap: 24px;
}

.first-steps__design {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.first-steps__design.is-ahead {
  position: absolute;
  inset: 0;
  overflow: hidden;
  opacity: 0;
}

.first-steps__names {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.first-steps__names label {
  display: grid;
  min-height: 44px;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.first-steps__names label:hover {
  background: var(--surface-lift);
}

.first-steps__names .is-on {
  border-color: var(--ink);
}

.first-steps__names label:has(input:focus-visible) {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

.first-steps__credit {
  min-width: 0;
  flex: 1;
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

.first-steps__credit a {
  text-decoration: underline;
}

.first-steps.is-wide {
  display: flex;
  width: 100%;
  height: 100%;
  max-width: none;
  margin: 0;
  flex-direction: column;
}

.is-wide .first-steps__design {
  min-height: 0;
  flex: 1;
}

@media (min-width: 641px) {
  .first-steps__names {
    width: 400px;
    flex-shrink: 0;
  }
}

@media (max-width: 640px) {
  .steps-page {
    --side: 20px;
  }

  .steps-page__head {
    min-height: 56px;
    padding: 6px 12px 6px var(--side);
  }

  .first-steps__title {
    margin-bottom: 32px;
    text-align: start;
    text-wrap: pretty;
  }

  .first-steps__title h1 {
    font-size: 26px;
  }

  .first-steps__title p {
    margin-top: 8px;
    font-size: 15px;
    line-height: 22px;
  }

  .first-steps__pace {
    grid-auto-flow: row;
    gap: 14px;
  }

  .steps-page__body {
    padding: 8px var(--side) 16px;
  }

  .steps-page__foot {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 12px var(--side) max(16px, env(safe-area-inset-bottom));
  }

  .first-steps__credit {
    flex: none;
    font-size: 12px;
    line-height: 16px;
    text-align: center;
  }

  .steps-page__foot .nd-btn-accent {
    height: 48px;
    font-size: 15px;
  }

  .is-tight .steps-page__head h1 {
    min-width: 0;
    flex: 1;
    font-size: 16px;
    letter-spacing: 0;
    text-wrap: balance;
  }

  .is-tight .steps-page__head {
    padding-inline-end: var(--side);
  }

  .is-tight .steps-page__head .nd-btn-accent {
    height: 40px;
    padding-inline: 20px;
    border-radius: 8px;
    font-size: 15px;
    font-weight: 600;
  }

  .is-tight .steps-page__body {
    padding-block: 4px 0;
  }

  .is-tight .steps-page__foot {
    min-height: 0;
    padding-block: 10px max(10px, env(safe-area-inset-bottom));
    border-top: 0;
  }
}

/* With the bars of the browser, most of them are as low as this. */
@media (max-width: 640px) and (max-height: 740px) {
  .first-steps__title {
    margin-bottom: 20px;
  }

  .first-steps__title h1 {
    font-size: 24px;
  }
}
</style>

<!-- What is around the page belongs to others, and would be in the way of its buttons. -->
<style>
:has(> #nd-main .steps-page) {
  height: 100dvh;
}

:has(> #nd-main .steps-page) > :is(header, footer),
body:has(.steps-page) :is(.nd-fab, .nd-toast-nudge) {
  display: none;
}

#nd-main:has(.steps-page) {
  min-height: 0;
  flex: 1;
  padding: 0;
}
</style>
