const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/**
 * "1.4 GB" for admin storage figures; binary steps, one decimal from MB up. With a locale, as its readers write it:
 * "1,4 GB", "5 MB".
 */
export function formatBytes(bytes: number, locale?: string): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  const digits = exponent >= 2 ? 1 : 0;
  const number = locale ? value.toLocaleString(locale, { maximumFractionDigits: digits }) : value.toFixed(digits);
  return `${number} ${UNITS[exponent]}`;
}

/** "140 MB", "1.7 GB": in steps of a thousand, for a size that is a limit or a guess. */
export function roundBytes(bytes: number, locale: string): string {
  const [unit, each, digits] = bytes < 1e9 ? (['megabyte', 1e6, 0] as const) : (['gigabyte', 1e9, 1] as const);
  const format = new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: digits });
  return format.format(Math.max(1, bytes / each));
}
