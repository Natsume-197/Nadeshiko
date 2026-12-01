const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** "1.4 GB" for admin storage figures; binary steps, one decimal from MB up. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${exponent >= 2 ? value.toFixed(1) : Math.round(value)} ${UNITS[exponent]}`;
}
