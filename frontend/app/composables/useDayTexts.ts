import { agoText, dayNames } from '~/utils/studyStats';

/** What the bars of a chart over days say: which ones they are for, how much there is, and how much there is up to them. */
export function useDayTexts(today: () => number) {
  const { t, locale } = useI18n();
  const { formatNumber } = useFormat();
  const names = computed(() => dayNames(locale.value));

  /** Those days. The ones around today have names of their own. */
  function when(from: number, to = from): string {
    const after = from - today();
    if (from === to && after === 0) return t('study.today.title');
    if (from === to && after === 1) return t('study.due.tomorrow');
    if (from === to && after === -1) return t('study.stats.time.yesterday');
    return names.value.span(from, to, today());
  }
  const cards = (count: number) => t('study.cards.count', { count: formatNumber(count) }, count);

  /** A text for each: when, how much and, with `running`, how much in all up to there. */
  function say(bars: ReadonlyArray<{ name: string; value: number }>, { amount = cards, running = false } = {}) {
    let before = 0;
    return bars.map(({ name, value }) => {
      before += value;
      const inAll = running
        ? t('study.stats.inAll', { count: amount === cards ? formatNumber(before) : amount(before) })
        : '';
      return [name, amount(value), inAll].filter(Boolean).join(' · ');
    });
  }
  /** The names of its ends, for a chart that goes from so many days ago to today, or from today on. */
  function ends(days: number, bars: number): string[] {
    const now = t('study.today.title');
    if (bars === 1) return [now];
    const far = agoText(days, locale.value);
    return days < 0 ? [far, now] : [now, far];
  }
  return { when, cards, say, ends };
}
