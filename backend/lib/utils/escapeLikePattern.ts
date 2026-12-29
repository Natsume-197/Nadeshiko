/** A text as itself inside a pattern of LIKE. */
export const escapeLikePattern = (value: string): string => value.replace(/[\\%_]/g, '\\$&');
