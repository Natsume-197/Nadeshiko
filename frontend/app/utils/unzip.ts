/** Reads zip files piece by piece, so that a package of several gigabytes never has to fit in memory. */

export interface ZipFile {
  name: string;
  /** Its size once out of the zip. */
  size: number;
  read: () => Promise<Uint8Array<ArrayBuffer>>;
}

const END_SIGNATURE = 0x06054b50;
const END64_SIGNATURE = 0x06064b50;
const END64_LOCATOR_SIGNATURE = 0x07064b50;
const ENTRY_SIGNATURE = 0x02014b50;
const END_SIZE = 22;
const LOCATOR_SIZE = 20;
/** A comment at the end of the file can be this long. */
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;
const IN_ZIP64 = 0xffffffff;

export class NotAZipError extends Error {
  constructor() {
    super('not a readable zip file');
    this.name = 'NotAZipError';
  }
}

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function bytesAt(file: Blob, from: number, to: number): Promise<Uint8Array<ArrayBuffer>> {
  if (from < 0 || to > file.size || from > to) throw new NotAZipError();
  return new Uint8Array(await file.slice(from, to).arrayBuffer());
}

/** Where the list of files is, how long it is and how many it names. */
async function findList(file: Blob): Promise<{ at: number; size: number; count: number }> {
  const tailAt = Math.max(0, file.size - END_SIZE - MAX_COMMENT - LOCATOR_SIZE);
  const tail = viewOf(await bytesAt(file, tailAt, file.size));
  let end = tail.byteLength - END_SIZE;
  while (end >= 0 && tail.getUint32(end, true) !== END_SIGNATURE) end -= 1;
  if (end < 0) throw new NotAZipError();
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const at = tail.getUint32(end + 16, true);
  if (count !== 0xffff && size !== IN_ZIP64 && at !== IN_ZIP64) return { at, size, count };

  const locator = end - LOCATOR_SIZE;
  if (locator < 0 || tail.getUint32(locator, true) !== END64_LOCATOR_SIGNATURE) throw new NotAZipError();
  const end64At = Number(tail.getBigUint64(locator + 8, true));
  const end64 = viewOf(await bytesAt(file, end64At, end64At + 56));
  if (end64.getUint32(0, true) !== END64_SIGNATURE) throw new NotAZipError();
  return {
    count: Number(end64.getBigUint64(32, true)),
    size: Number(end64.getBigUint64(40, true)),
    at: Number(end64.getBigUint64(48, true)),
  };
}

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The numbers too big for the entry itself, in the order the format gives them. */
function bigNumbers(extra: DataView, wanted: number): number[] {
  let at = 0;
  while (at + 4 <= extra.byteLength) {
    const length = extra.getUint16(at + 2, true);
    if (extra.getUint16(at, true) === 1 && length >= wanted * 8) {
      return Array.from({ length: wanted }, (_, index) => Number(extra.getBigUint64(at + 4 + index * 8, true)));
    }
    at += 4 + length;
  }
  throw new NotAZipError();
}

/** The files of a zip by name. Nothing is read until it is asked for. */
export async function openZip(file: Blob): Promise<Map<string, ZipFile>> {
  const list = await findList(file);
  const bytes = await bytesAt(file, list.at, list.at + list.size);
  const view = viewOf(bytes);
  const decoder = new TextDecoder();
  const files = new Map<string, ZipFile>();
  let at = 0;
  for (let index = 0; index < list.count; index += 1) {
    if (at + 46 > view.byteLength || view.getUint32(at, true) !== ENTRY_SIGNATURE) throw new NotAZipError();
    const method = view.getUint16(at + 10, true);
    let packed = view.getUint32(at + 20, true);
    let size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    let localAt = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (size === IN_ZIP64 || packed === IN_ZIP64 || localAt === IN_ZIP64) {
      const big = [size, packed, localAt].map((value) => value === IN_ZIP64);
      const extraAt = at + 46 + nameLength;
      const numbers = bigNumbers(viewOf(bytes.subarray(extraAt, extraAt + extraLength)), big.filter(Boolean).length);
      if (big[0]) size = numbers.shift() as number;
      if (big[1]) packed = numbers.shift() as number;
      if (big[2]) localAt = numbers.shift() as number;
    }
    files.set(name, {
      name,
      size,
      async read() {
        const header = viewOf(await bytesAt(file, localAt, localAt + 30));
        const dataAt = localAt + 30 + header.getUint16(26, true) + header.getUint16(28, true);
        const data = await bytesAt(file, dataAt, dataAt + packed);
        if (method === STORED) return data;
        if (method === DEFLATED) return inflate(data);
        throw new NotAZipError();
      },
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}
