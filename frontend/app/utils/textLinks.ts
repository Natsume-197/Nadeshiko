/** An address, with the parentheses that are its own: those of Wikipedia have them. */
const ADDRESS = /https?:\/\/(?:[^\s<>()"「」『』（）【】、。]|\([^\s<>()"]*\))+/g;
/** What comes after an address and is not of it. */
const AFTER = /[.,;:!?'’”]+$/;

export interface TextPart {
  text: string;
  href?: string;
}

/** A text in pieces, with the addresses in it apart for the reader to open them. */
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const { 0: found, index } of text.matchAll(ADDRESS)) {
    const href = found.replace(AFTER, '');
    if (!URL.canParse(href)) continue;
    if (index > from) parts.push({ text: text.slice(from, index) });
    parts.push({ text: href, href });
    from = index + href.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}
