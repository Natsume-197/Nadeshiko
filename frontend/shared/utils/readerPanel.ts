/** The page the reader's web shows in a panel when a word of a book is tapped, without its locale. */
export const READER_PANEL_PATH = '/reader/word';

/** The longest sentence the panel asks about; the reader cuts at 400. */
export const SENTENCE_MAX = 500;

/** The origin of the reader's web, or null while there is none: then nothing links to it nor may embed the panel. */
export function readerOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const { protocol, origin } = new URL(value);
  return protocol === 'https:' || protocol === 'http:' ? origin : null;
}
