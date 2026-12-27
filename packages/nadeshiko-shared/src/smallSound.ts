/** Makes the readers' uncompressed sounds lighter before they are kept: each weighs as much as twenty of the others. */

/** From here on it is worth it. */
const LARGE = 150_000;
/** What a WAV says before its sound. */
const HEADER = 44;

/** How to read a sample, from -1 to 1, by its kind (1 is a whole number, 3 has decimals) and its bits. */
const SAMPLES: Record<string, (file: DataView, at: number) => number> = {
  '1/16': (file, at) => file.getInt16(at, true) / 2 ** 15,
  '1/24': (file, at) => (file.getInt16(at + 1, true) * 256 + file.getUint8(at)) / 2 ** 23,
  '1/32': (file, at) => file.getInt32(at, true) / 2 ** 31,
  '3/32': (file, at) => file.getFloat32(at, true),
};

const nameAt = (file: DataView, at: number): string =>
  String.fromCharCode(...[0, 1, 2, 3].map((n) => file.getUint8(at + n)));

/** Where each part of a WAV begins, and its size. */
function partsOf(file: DataView): Map<string, { from: number; size: number }> {
  const parts = new Map<string, { from: number; size: number }>();
  if (nameAt(file, 0) !== 'RIFF' || nameAt(file, 8) !== 'WAVE') return parts;
  for (let at = 12; at + 8 <= file.byteLength; ) {
    const [name, from] = [nameAt(file, at), at + 8];
    const left = file.byteLength - from;
    const said = file.getUint32(at + 4, true);
    // A program that wrote the sound as it came never went back to say how long it was.
    const size = name === 'data' && said === 0 ? left : Math.min(said, left);
    parts.set(name, { from, size });
    at = from + size + (size % 2);
  }
  return parts;
}

/** In one channel of 16 bits, which is all that a voice needs and what everything plays. */
export function smallSound(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (bytes.length <= LARGE) return bytes;
  const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = partsOf(file);
  const [format, data] = [parts.get('fmt '), parts.get('data')];
  if (!format || format.size < 16 || !data) return bytes;

  const said = file.getUint16(format.from, true);
  const kind = said === 0xfffe && format.size >= 26 ? file.getUint16(format.from + 24, true) : said;
  const channels = file.getUint16(format.from + 2, true);
  const perSecond = file.getUint32(format.from + 4, true);
  const bits = file.getUint16(format.from + 14, true);
  const read = SAMPLES[`${kind}/${bits}`];
  // With more than two channels, the voice is in one of them, and it would be lost among the others.
  if (!read || channels < 1 || channels > 2 || channels * bits <= 16) return bytes;

  const each = bits / 8;
  const length = Math.floor(data.size / (channels * each));
  const small = new DataView(new ArrayBuffer(HEADER + 2 * length));
  const write = (at: number, name: string) => {
    for (let n = 0; n < name.length; n++) small.setUint8(at + n, name.charCodeAt(n));
  };
  write(0, 'RIFF');
  small.setUint32(4, small.byteLength - 8, true);
  write(8, 'WAVEfmt ');
  small.setUint32(16, 16, true);
  small.setUint16(20, 1, true);
  small.setUint16(22, 1, true);
  small.setUint32(24, perSecond, true);
  small.setUint32(28, 2 * perSecond, true);
  small.setUint16(32, 2, true);
  small.setUint16(34, 16, true);
  write(36, 'data');
  small.setUint32(40, 2 * length, true);
  for (let n = 0; n < length; n++) {
    const at = data.from + n * channels * each;
    const sample = channels === 2 ? (read(file, at) + read(file, at + each)) / 2 : read(file, at);
    small.setInt16(HEADER + 2 * n, Math.max(-32_768, Math.min(32_767, Math.round(sample * 32_768))), true);
  }
  return new Uint8Array(small.buffer);
}
