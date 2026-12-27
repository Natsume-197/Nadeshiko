export function getCurrentYear(): number {
  const currentDate = new Date();
  return currentDate.getFullYear();
}

export { formatMs } from '@brigadasos/nadeshiko-shared/ankiFields';
