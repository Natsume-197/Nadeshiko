/**
 * A text made small, to travel in JSON and to be kept: the templates of one deck are a megabyte, and what its notes say a
 * hundred. The letter it begins with says how it is written.
 */

const SMALL = 'z';
/** As it was, from a browser that cannot make it small. */
const WHOLE = 't';
/** Letters that `String.fromCharCode` takes at a time. */
const PIECE = 32_768;

function base64Of(bytes: Uint8Array): string {
  let letters = '';
  for (let at = 0; at < bytes.length; at += PIECE) letters += String.fromCharCode(...bytes.subarray(at, at + PIECE));
  return btoa(letters);
}

const throughStream = async (bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

export async function packText(text: string): Promise<string> {
  if (typeof CompressionStream === 'undefined') return WHOLE + text;
  return SMALL + base64Of(await throughStream(new TextEncoder().encode(text), new CompressionStream('deflate-raw')));
}

export async function unpackText(packed: string): Promise<string> {
  const text = packed.slice(1);
  if (packed[0] !== SMALL) return text;
  const bytes = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
  return new TextDecoder().decode(await throughStream(bytes, new DecompressionStream('deflate-raw')));
}

/** Whether something that arrived can be one of these. */
export const isPacked = (value: unknown): value is string =>
  typeof value === 'string' && (value[0] === WHOLE ? !value.includes('\0') : /^z[A-Za-z\d+/]+={0,2}$/.test(value));
