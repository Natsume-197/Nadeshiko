/** Just enough of protocol buffers to read what Anki keeps in its files: the fields of a message, by number. */

export type ProtoValue = number | Uint8Array;

const VARINT = 0;
const FIXED64 = 1;
const BYTES = 2;
const FIXED32 = 5;

/** Every value of every field, in order. Whole numbers come as numbers, exact up to 2^53. */
export function readProto(bytes: Uint8Array): Map<number, ProtoValue[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fields = new Map<number, ProtoValue[]>();
  let at = 0;
  const varint = () => {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = bytes[at];
      if (byte === undefined) throw new RangeError('protobuf message cut short');
      at += 1;
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
      scale *= 0x80;
    }
  };
  while (at < bytes.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const type = tag % 8;
    let value: ProtoValue;
    if (type === VARINT) value = varint();
    else if (type === BYTES) {
      const length = varint();
      if (at + length > bytes.length) throw new RangeError('protobuf message cut short');
      value = bytes.subarray(at, at + length);
      at += length;
    } else if (type === FIXED32) {
      value = view.getFloat32(at, true);
      at += 4;
    } else if (type === FIXED64) {
      value = view.getFloat64(at, true);
      at += 8;
    } else throw new RangeError(`protobuf field of type ${type}`);
    const values = fields.get(field);
    if (values) values.push(value);
    else fields.set(field, [value]);
  }
  return fields;
}

const decoder = new TextDecoder();

export function protoText(fields: Map<number, ProtoValue[]>, field: number): string {
  const value = fields.get(field)?.at(-1);
  return value instanceof Uint8Array ? decoder.decode(value) : '';
}

export function protoNumber(fields: Map<number, ProtoValue[]>, field: number): number {
  const value = fields.get(field)?.at(-1);
  return typeof value === 'number' ? value : 0;
}
