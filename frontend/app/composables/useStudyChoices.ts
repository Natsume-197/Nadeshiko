import { CARD_TEMPLATES } from '#shared/utils/cardTemplates';
import { LISTENING_AMOUNTS } from '@brigadasos/nadeshiko-shared/studyApi';
import { dragChoices, sideAnswer } from '~/utils/cardDrag';
import type { StudyOptions } from '~/utils/study';

/** The name of our own design. */
export const OUR_DESIGN = 'nadeshiko';
const MINUTES_A_DAY = 1_440;
const DAYS_A_YEAR = 365;
const HALF_A_YEAR = 183;
const MAX_STEPS = 6;
const SHORTEST_STEP = 0.1;

interface Choice<T> {
  value: T;
  label: string;
  about?: string;
}
/** What they have now is always one of the choices, though it is not one of the usual ones. */
const withNow = <T>(usual: readonly T[], now: T, isSame: (a: T, b: T) => boolean): T[] =>
  usual.some((one) => isSame(one, now)) ? [...usual] : [...usual, now];
const inOrder = (usual: readonly number[], now: number): number[] =>
  // Zero is no limit, and goes first.
  withNow(usual, now, Object.is).sort((a, b) => a - b);

/** What each setting of the study area can be, named as its menus name it: for all the decks and for one of them. */
export function useStudyChoices() {
  const { t, locale } = useI18n();
  const { formatNumber } = useFormat();
  const { offered } = useCardTemplates();

  const named = <T>(values: readonly T[], name: (value: T) => string): Array<Choice<T>> =>
    values.map((value) => ({ value, label: name(value) }));
  /** Each of them, by the end of the key of its name. */
  const listed = <K extends keyof StudyOptions>(names: ReadonlyArray<readonly [StudyOptions[K], string]>) =>
    computed(() =>
      names.map(([value, name]): Choice<StudyOptions[K]> => ({ value, label: t(`study.settings.${name}`) })),
    );
  const unit = (value: number, name: string, unitDisplay: 'long' | 'short' | 'narrow') =>
    new Intl.NumberFormat(locale.value, { style: 'unit', unit: name, unitDisplay }).format(value);

  /** Minutes as Anki writes them: 1m 10m 1d. */
  const stepsText = (steps: readonly number[]): string =>
    steps
      .map((minutes) => {
        if (minutes % MINUTES_A_DAY === 0) return unit(minutes / MINUTES_A_DAY, 'day', 'narrow');
        return minutes % 60 === 0 ? unit(minutes / 60, 'hour', 'narrow') : unit(minutes, 'minute', 'narrow');
      })
      .join(' ');
  /** A menu chooses by a value that can be compared, so the steps go as text. */
  const stepsKey = (steps: readonly number[]) => steps.join(' ');
  const readSteps = (key: string) => key.split(' ').filter(Boolean).map(Number);
  const steps = (usual: ReadonlyArray<readonly number[]>, now: readonly number[]): Array<Choice<string>> =>
    withNow(usual, now, (a, b) => stepsKey(a) === stepsKey(b)).map((one) => ({
      value: stepsKey(one),
      label: one.length > 0 ? stepsText(one) : t('study.settings.noSteps'),
    }));

  function waitText(days: number): string {
    if (days === 0) return t('study.settings.longestNone');
    if (days === HALF_A_YEAR) return unit(6, 'month', 'long');
    return days % DAYS_A_YEAR === 0 ? unit(days / DAYS_A_YEAR, 'year', 'long') : unit(days, 'day', 'long');
  }
  function hourText(hour: number): string {
    const format = new Intl.DateTimeFormat(locale.value, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
    return format.format(new Date(Date.UTC(2026, 0, 1, hour)));
  }

  return {
    stepsText,
    stepsKey,
    readSteps,
    /** Steps as they are typed: the minutes of each one, with a space between them. */
    typedSteps(typed: string): string | null {
      const all = typed
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map(Number);
      const isRight = all.length <= MAX_STEPS && all.every((one) => one >= SHORTEST_STEP && one <= MINUTES_A_DAY);
      return isRight ? stepsKey(all) : null;
    },
    /** An amount as it is typed, up to so many. */
    typedCount: (max: number) => (typed: string) => {
      const digits = typed.replace(/\D/g, '');
      return digits === '' ? null : Math.min(max, Number(digits));
    },
    /** How minutes and seconds read beside a number. */
    unit,
    unitName: (name: 'minute' | 'second') =>
      new Intl.NumberFormat(locale.value, { style: 'unit', unit: name, unitDisplay: 'short' })
        .formatToParts(2)
        .find(({ type }) => type === 'unit')?.value ?? '',
    newSteps: (now: readonly number[]) => steps([[1, 10], [10], [1, 10, MINUTES_A_DAY]], now),
    againSteps: (now: readonly number[]) => steps([[10], [1, 10], [MINUTES_A_DAY]], now),
    maxReviews: (now: number) =>
      named(inOrder([0, 50, 100, 200, 300], now), (value) =>
        value === 0 ? t('study.settings.allReviews') : formatNumber(value),
      ),
    pauses(now: StudyOptions['pauseNewAbove']): Array<Choice<StudyOptions['pauseNewAbove']>> {
      const amounts = named(inOrder([0, 50, 100, 200], now === 'day' ? 0 : now), (value) =>
        value === 0 ? t('study.settings.never') : t('study.settings.over', { count: formatNumber(value) }),
      );
      const day = {
        value: 'day',
        label: t('study.settings.pauseDay'),
        about: t('study.settings.pauseDayAbout'),
      } as const;
      return [...amounts.slice(0, 1), day, ...amounts.slice(1)];
    },
    longestWaits: (now: number) => named(inOrder([0, HALF_A_YEAR, DAYS_A_YEAR, 2 * DAYS_A_YEAR], now), waitText),
    /** What dragging the card to one side can answer, by the names of the buttons. */
    dragAnswers: (buttons: 2 | 4) =>
      named(dragChoices(buttons), (choice) => {
        const answer = sideAnswer(choice, buttons);
        return answer ? t(`study.review.${answer.name}`) : t('study.settings.swipeNothing');
      }),
    dayStarts: (now: number) => named(inOrder([0, 2, 4, 6], now), hourText),
    /** Null is without a reminder. */
    reminders: (now: number | null): Array<Choice<number | null>> => [
      { value: null, label: t('study.settings.off') },
      ...named(now === null ? [8, 12, 18, 20, 22] : inOrder([8, 12, 18, 20, 22], now), hourText),
    ],
    listenings: computed(() =>
      named(LISTENING_AMOUNTS, (count) =>
        count === 0 ? t('study.settings.off') : t('study.settings.listeningAmount', { count: formatNumber(count) }),
      ),
    ),
    reviewOrders: listed<'order'>([
      ['due', 'orderDue'],
      ['fragile', 'orderFragile'],
      ['sure', 'orderSure'],
      ['hardest', 'orderHardest'],
      ['easiest', 'orderEasiest'],
      ['common', 'orderCommon'],
      ['random', 'orderRandom'],
    ]),
    newPlaces: listed<'newPlace'>([
      ['mixed', 'newPlaceMixed'],
      ['first', 'newPlaceFirst'],
      ['last', 'newPlaceLast'],
    ]),
    designs: computed(() => [
      { value: OUR_DESIGN, label: 'Nadeshiko' },
      ...offered.map((id) => ({ value: id as string, label: CARD_TEMPLATES[id].name })),
    ]),
    fronts: listed<'front'>([
      ['word', 'frontWord'],
      ['both', 'frontBoth'],
      ['hint', 'frontHint'],
      ['sentence', 'frontSentence'],
    ]),
    /** Our own design always has the sentence, which says which of its meanings the word has. */
    ourFronts: listed<'front'>([
      ['both', 'frontBoth'],
      ['sentence', 'frontSentence'],
    ]),
    readings: listed<'frontReading'>([
      ['never', 'neverShown'],
      ['new', 'frontReadingNew'],
      ['always', 'always'],
    ]),
    pictures: listed<'picture'>([
      ['back', 'pictureBack'],
      ['front', 'pictureFront'],
      ['covered', 'pictureCovered'],
      ['never', 'neverShown'],
    ]),
    scenes: computed(
      (): Array<Choice<StudyOptions['scenes']>> => [
        { value: 'best', label: t('study.settings.scenesLevel'), about: t('study.settings.scenesLevelAbout') },
        { value: 'new', label: t('study.settings.scenesNew') },
        { value: 'mine', label: t('study.settings.scenesMine') },
        { value: 'same', label: t('study.settings.scenesSame') },
      ],
    ),
    frontSounds: listed<'frontSound'>([
      ['none', 'soundNone'],
      ['new', 'soundNew'],
      ['word', 'soundWord'],
      ['scene', 'soundScene'],
    ]),
    backSounds: listed<'backSound'>([
      ['scene', 'soundScene'],
      ['word', 'soundWord'],
      ['both', 'soundBoth'],
      ['none', 'soundNone'],
    ]),
    speeds: listed<'soundSpeed'>([
      [0.75, 'speedSlow'],
      [1, 'speedNormal'],
    ]),
    textSizes: listed<'textSize'>([
      ['small', 'sizeSmall'],
      ['normal', 'sizeNormal'],
      ['large', 'sizeLarge'],
      ['largest', 'sizeLargest'],
    ]),
  };
}
