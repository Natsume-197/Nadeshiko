/**
 * When Chrome (159) imitates a phone, it draws whatever runs in a process of its own smaller than its place, by the
 * density of the phone over the one of the screen. A frame with `sandbox` does, so a card was in a corner of the review.
 * No real phone does this.
 *
 * It is only corrected for those who work on the site in their own computer: the same page goes into the frame as text.
 * A text has no origin either, and the same policy goes with it, but it is less shut in than with `sandbox`: it could
 * take the whole tab somewhere else. What readers get is never touched.
 */

/** Names that always are this same computer. */
const isHere = (src: string) => /^https?:\/\/[\w-]+\.localhost(?::\d+)?\//.test(src);

/** More than a rounding, or a bar to scroll. */
const DIFFERENT = 0.06;
export const isShrunk = (src: string, place: number, width: number): boolean =>
  isHere(src) && place > 0 && width > 0 && Math.abs(place / width - 1) > DIFFERENT;

/** The page is the same for every card, but not the folder of its files. Null until the imitation is seen. */
let page: { html: string; policy: string } | null = null;

const inAttribute = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

export function textOfPage(src: string): string | null {
  if (!page || !isHere(src)) return null;
  const head =
    `<head><meta http-equiv="Content-Security-Policy" content="${inAttribute(page.policy)}">` +
    `<base href="${inAttribute(src)}">`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(page.html.replace('<head>', () => head))}`;
}

export async function loadPageAsText(src: string): Promise<string | null> {
  try {
    const answer = await fetch(src);
    const policy = answer.headers.get('content-security-policy');
    if (!answer.ok || !policy) return null;
    // Only a header can ask for a `sandbox`.
    page ??= { html: await answer.text(), policy: policy.replace(/^sandbox[^;]*;\s*/, '') };
    return textOfPage(src);
  } catch {
    return null;
  }
}
