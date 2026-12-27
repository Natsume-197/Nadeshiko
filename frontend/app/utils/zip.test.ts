import { expect, test } from 'vitest';
import { crc32, zipParts } from './zip';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Reads a zip the way programs do: from the list at its end. */
async function unzip(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  let at = view.getUint32(end + 16, true);
  return Array.from({ length: view.getUint16(end + 10, true) }, () => {
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const crc = view.getUint32(at + 16, true);
    const local = view.getUint32(at + 42, true);
    const start = local + 30 + view.getUint16(local + 26, true);
    at += 46 + nameLength;
    return { name, text: decoder.decode(bytes.subarray(start, start + size)), crc };
  });
}

test('crc32 matches the standard check value', () => {
  expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926);
});

test('every file comes back with its name, its content and its checksum', async () => {
  const parts = zipParts([
    { name: 'nadeshiko-word-タベル-2.opus', data: encoder.encode('sound') },
    { name: '0', data: encoder.encode('') },
    { name: 'media', data: encoder.encode('{"0":"食べる.webp"}') },
  ]);

  expect(await unzip(new Blob(parts))).toEqual([
    { name: 'nadeshiko-word-タベル-2.opus', text: 'sound', crc: 0xf88ec384 },
    { name: '0', text: '', crc: 0 },
    { name: 'media', text: '{"0":"食べる.webp"}', crc: 0x9d1f2c5d },
  ]);
});
