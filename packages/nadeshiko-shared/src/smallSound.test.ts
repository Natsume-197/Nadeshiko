import { describe, expect, test } from 'vitest';
import { smallSound } from './smallSound';

/** A whole number of so many bytes, as a WAV writes it. */
const bytesOf = (value: number, size: number) => Array.from({ length: size }, (_, n) => (value >> (8 * n)) & 255);
const lettersOf = (text: string) => Array.from(text, (letter) => letter.charCodeAt(0));
const part = (name: string, content: number[], size = content.length) => [
  ...lettersOf(name),
  ...bytesOf(size, 4),
  ...content,
  ...(content.length % 2 ? [0] : []),
];
const floats = (...values: number[]) => [...new Uint8Array(Float32Array.from(values).buffer)];

interface Wave {
  kind?: number;
  channels?: number;
  bits?: number;
  /** The first samples, one channel after another. Silence follows. */
  samples: number[];
  /** What else its format says, and what comes before the sound. */
  more?: number[];
  before?: number[];
  size?: number;
}
const SILENCE = 200_000;
function wave({ kind = 1, channels = 2, bits = 16, samples, more = [], before = [], size }: Wave) {
  const each = (channels * bits) / 8;
  const format = [
    ...bytesOf(kind, 2),
    ...bytesOf(channels, 2),
    ...bytesOf(48_000, 4),
    ...bytesOf(48_000 * each, 4),
    ...bytesOf(each, 2),
    ...bytesOf(bits, 2),
    ...more,
  ];
  const sound = part('data', samples, size ?? samples.length + SILENCE);
  const parts = [...part('fmt ', format), ...before, ...sound];
  const start = [...lettersOf('RIFF'), ...bytesOf(4 + parts.length + SILENCE, 4), ...lettersOf('WAVE'), ...parts];
  const file = new Uint8Array(start.length + SILENCE);
  file.set(start);
  return file;
}

/** What a small one says of itself, and its first samples. */
function read(bytes: Uint8Array<ArrayBuffer>, count: number) {
  const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const letters = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  expect([letters(0, 4), letters(8, 16), letters(36, 40)]).toEqual(['RIFF', 'WAVEfmt ', 'data']);
  expect([file.getUint32(4, true), file.getUint32(40, true)]).toEqual([bytes.length - 8, bytes.length - 44]);
  // Plain numbers, one channel, samples and bytes in a second, bytes and bits of a sample.
  expect([20, 22, 32, 34].map((at) => file.getUint16(at, true))).toEqual([1, 1, 2, 16]);
  expect([24, 28].map((at) => file.getUint32(at, true))).toEqual([48_000, 96_000]);
  return Array.from({ length: count }, (_, n) => file.getInt16(44 + 2 * n, true));
}

describe('a sound that nobody compressed', () => {
  test('goes in one channel, half as heavy', () => {
    const samples = [1_000, 3_000, -32_768, -32_768, 32_767, 32_767, 500, -500].flatMap((one) => bytesOf(one, 2));
    const small = smallSound(wave({ samples }));
    expect(small).toHaveLength(44 + (samples.length + SILENCE) / 2);
    expect(read(small, 5)).toEqual([2_000, -32_768, 32_767, 0, 0]);
  });

  test.each<[string, Wave]>([
    [
      '24 bits',
      { bits: 24, samples: [4_194_304, 4_194_304, -8_388_608, -8_388_608].flatMap((one) => bytesOf(one, 3)) },
    ],
    ['32 bits', { bits: 32, samples: [2 ** 30, 2 ** 30, -(2 ** 31), -(2 ** 31)].flatMap((one) => bytesOf(one, 4)) }],
    ['decimals', { kind: 3, bits: 32, samples: floats(0.5, 0.5, -1.5, -1.5) }],
    ['one channel of decimals', { kind: 3, channels: 1, bits: 32, samples: floats(0.5, -1.5) }],
    [
      'the longer kind of format',
      {
        kind: 0xfffe,
        bits: 24,
        more: [22, 0, 24, 0, 3, 0, 0, 0, 1, 0, ...Array(14).fill(0)],
        samples: [0, 0, 64, 0, 0, 64, 0, 0, 128, 0, 0, 128],
      },
    ],
  ])('is read with %s', (_name, one) => {
    expect(read(smallSound(wave(one)), 3)).toEqual([16_384, -32_768, 0]);
  });

  test('is found after what a program noted before it, and to its end when it does not say how long it is', () => {
    const samples = [...bytesOf(7, 2), ...bytesOf(9, 2)];
    for (const more of [{ before: part('LIST', lettersOf('Shows')) }, { size: 0 }, { size: 0xffffffff }]) {
      const small = smallSound(wave({ samples, ...more }));
      expect(small).toHaveLength(44 + (samples.length + SILENCE) / 2);
      expect(read(small, 2)).toEqual([8, 0]);
    }
  });

  test('is found in the middle of a larger piece of memory', () => {
    const one = wave({ samples: [...bytesOf(7, 2), ...bytesOf(9, 2)] });
    const piece = new Uint8Array(one.length + 6);
    piece.set(one, 3);
    expect(read(smallSound(piece.subarray(3, 3 + one.length)), 1)).toEqual([8]);
  });
});

test.each([
  ['is light already', wave({ samples: [] }).slice(0, 150_000)],
  ['is in one channel already', wave({ channels: 1, samples: [] })],
  ['has the voice in one of many channels', wave({ channels: 6, samples: [] })],
  ['is packed in a way of its own', wave({ kind: 2, bits: 4, samples: [] })],
  ['is compressed', Uint8Array.from({ length: 200_000 }, (_, n) => lettersOf('ID3')[n] ?? 0)],
  ['has only a beginning', Uint8Array.from({ length: 200_000 }, (_, n) => lettersOf('RIFF....WAVE')[n] ?? 0)],
])('a sound that %s goes as it is', (_name, bytes) => {
  expect(smallSound(bytes)).toBe(bytes);
});
