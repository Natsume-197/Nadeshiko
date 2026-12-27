import { expect, test } from 'vitest';
import { protoNumber, protoText, readProto } from './protobuf';

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));

test('reads the fields of a message by number', () => {
  // 1: 300 · 2: "testing" · 3: 1.5 as a float · 4: -2 as a double · 2 again: "猫"
  const fields = readProto(bytes('08ac02120774657374696e671d0000c03f2100000000000000c01203e78cab'));
  expect(protoNumber(fields, 1)).toBe(300);
  expect(protoNumber(fields, 3)).toBe(1.5);
  expect(protoNumber(fields, 4)).toBe(-2);
  expect(fields.get(2)).toHaveLength(2);
  // The last one counts, as the format says.
  expect(protoText(fields, 2)).toBe('猫');
});

test('a field that is not there reads as empty', () => {
  const fields = readProto(bytes(''));
  expect([protoText(fields, 1), protoNumber(fields, 1)]).toEqual(['', 0]);
});

test('a number keeps its value beyond 32 bits', () => {
  expect(protoNumber(readProto(bytes('0880f4a9d2f933')), 1)).toBe(1_785_000_000_000);
});

test.each([
  ['a number', '08ac'],
  ['a text', '120774'],
])('%s cut short is refused', (_, hex) => {
  expect(() => readProto(bytes(hex))).toThrow(RangeError);
});
