const OPEN_BOOK = /(\/reader)\?[^"\\\s]*/g;

/** What somebody reads is theirs: the open book is in the address of the reader, and analytics sends addresses. */
export function withoutOpenBook<Sent>(sent: Sent): Sent {
  const text = JSON.stringify(sent);
  return text?.includes('/reader?') ? JSON.parse(text.replace(OPEN_BOOK, '$1')) : sent;
}
