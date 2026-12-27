/** What a file of a reader's is. Everything that is not on this list goes out as plain text, which no browser runs. */

const TYPES: ReadonlyMap<string, string> = new Map([
  ...['jpg', 'jpeg', 'jfif'].map((name) => [name, 'image/jpeg'] as const),
  ['png', 'image/png'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['bmp', 'image/bmp'],
  ['ico', 'image/x-icon'],
  ['svg', 'image/svg+xml'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['wav', 'audio/wav'],
  ['flac', 'audio/flac'],
  ...['ogg', 'oga', 'opus', 'spx'].map((name) => [name, 'audio/ogg'] as const),
  ['mp4', 'video/mp4'],
  ['m4v', 'video/mp4'],
  ['webm', 'video/webm'],
  ['ogv', 'video/ogg'],
  ['mov', 'video/quicktime'],
  ['3gp', 'video/3gpp'],
  ['ttf', 'font/ttf'],
  ['otf', 'font/otf'],
  ['woff', 'font/woff'],
  ['woff2', 'font/woff2'],
  ['css', 'text/css; charset=utf-8'],
  ...['js', 'mjs'].map((name) => [name, 'text/javascript; charset=utf-8'] as const),
]);

/** How the files of each type begin, for the ones whose name does not say it: dictionaries and downloads leave many
 * without an extension, and a browser shows no picture that comes as text. */
const BEGINNINGS: ReadonlyArray<readonly [type: string, at: number, text: string]> = [
  ['image/png', 0, '\x89PNG'],
  ['image/jpeg', 0, '\xff\xd8\xff'],
  ['image/gif', 0, 'GIF8'],
  ['image/webp', 8, 'WEBP'],
  ['image/avif', 4, 'ftypavif'],
  ['image/avif', 4, 'ftypavis'],
  ['audio/wav', 8, 'WAVE'],
  ['audio/ogg', 0, 'OggS'],
  ['audio/mpeg', 0, 'ID3'],
  // A sound can also begin with its first moment: MPEG 1, and 2 as synthetic voices do.
  ...['\xff\xfb', '\xff\xfa', '\xff\xf3', '\xff\xf2'].map((text) => ['audio/mpeg', 0, text] as const),
  ...['\xff\xf1', '\xff\xf9'].map((text) => ['audio/aac', 0, text] as const),
  ['audio/flac', 0, 'fLaC'],
  ['audio/mp4', 4, 'ftypM4A'],
  ['video/mp4', 4, 'ftyp'],
  ['video/webm', 0, '\x1a\x45\xdf\xa3'],
  ['font/woff2', 0, 'wOF2'],
  ['font/woff', 0, 'wOFF'],
  ['font/otf', 0, 'OTTO'],
];

function typeByContent(content: Uint8Array): string | undefined {
  const start = Buffer.from(content.subarray(0, 16)).toString('latin1');
  return BEGINNINGS.find(([, at, text]) => start.startsWith(text, at))?.[0];
}

const typeByName = (name: string): string | undefined =>
  TYPES.get(/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '');

export const typeOfFile = (name: string, content: Uint8Array): string =>
  typeByName(name) ?? typeByContent(content) ?? 'text/plain; charset=utf-8';

/**
 * The type of a picture, or of something to hear, that a card brought here; null when it is anything else, or nothing.
 * What it is says more than its name, but some sounds begin in a way of their own.
 */
export function typeOfOwn(kind: 'picture' | 'sound', name: string, content: Uint8Array): string | null {
  if (content.length === 0) return null;
  const type = typeByContent(content) ?? (kind === 'sound' ? typeByName(name) : undefined);
  return type && (kind === 'sound' ? /^(audio|video)\// : /^image\//).test(type) ? type : null;
}

const EXTENSIONS = new Map([...TYPES].reverse().map(([extension, type]) => [type, extension]));
/** The usual ending of the files of a type. */
export const extensionOf = (type: string): string => EXTENSIONS.get(type) ?? 'bin';
