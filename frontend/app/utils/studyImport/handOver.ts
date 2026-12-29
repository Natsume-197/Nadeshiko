/** What the address of the page that brings cards in says, for a file of Anki. */
export const ANKI_FILE = { from: 'anki' };
/** For a deck that someone else made, which the reader has never studied. */
export const DOWNLOADED_DECK = { ...ANKI_FILE, deck: 'downloaded' };

/** A file chosen on another page, on its way to the one that brings it in. */
let waiting: File | null = null;

export const handOverImport = (file: File): void => {
  waiting = file;
};
/** It is taken once. */
export function takeImport(): File | null {
  const file = waiting;
  waiting = null;
  return file;
}
