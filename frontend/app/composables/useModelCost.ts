import { useFormat } from './useFormat';

/** Measured with the GPU that reads them: about 180 sentences a second at 0.00032 dollars, and half a minute to start. */
const SENTENCES_PER_MINUTE = 10_800;
const START_MINUTES = 0.5;
const CENTS_PER_SENTENCE = 0.00018;

/** About how long our model takes with some sentences, and how much it costs. */
export function useModelCost() {
  const { t } = useI18n();
  const { formatNumber, formatUsdCents } = useFormat();

  const minutesOf = (sentences: number) => Math.ceil(START_MINUTES + sentences / SENTENCES_PER_MINUTE);

  function timeOf(sentences: number): string {
    const minutes = minutesOf(sentences);
    if (minutes < 90) return t('adminWords.minutes', { count: formatNumber(minutes) }, minutes);
    return t('adminWords.hours', { count: formatNumber(Math.round(minutes / 60)) });
  }
  const leftOf = (sentences: number) => t('adminWords.left', { time: timeOf(sentences) }, minutesOf(sentences));

  function costOf(sentences: number): string {
    const cents = Math.ceil(sentences * CENTS_PER_SENTENCE);
    return cents <= 10
      ? t('adminWords.costUnder', { price: formatUsdCents(10) })
      : t('adminWords.cost', { price: formatUsdCents(Math.ceil(cents / 10) * 10) });
  }

  return { timeOf, leftOf, costOf };
}
