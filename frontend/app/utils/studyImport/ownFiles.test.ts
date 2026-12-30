import {
  LOOK_FILE,
  MAX_OWN_FILE_BYTES,
  type MissingFile,
  OWN_BATCH_FILES,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { describe, expect, test, vi } from 'vitest';
import type { AnkiMedia } from '../ankiFile';
import { liveFiles, packageFiles } from './ownFiles';

// They say so in what they leave.
vi.mock('./smallPicture', () => ({
  smallPicture: async (bytes: Uint8Array) =>
    bytes.length > 1_000_000 ? new TextEncoder().encode('small') : new Uint8Array(bytes),
}));
vi.mock('@brigadasos/nadeshiko-shared/smallSound', () => ({
  smallSound: (bytes: Uint8Array) => (bytes.length === 1_234_567 ? new TextEncoder().encode('light') : bytes),
}));

const [PICTURE, SOUND, WORD] = [0, 1, 2];
const file = (content: string | number) => ({
  size: typeof content === 'number' ? content : content.length,
  read: async () => (typeof content === 'number' ? new Uint8Array(content) : new TextEncoder().encode(content)),
});
const media = (files: Record<string, string | number>): AnkiMedia =>
  new Map(Object.entries(files).map(([name, content]) => [name, file(content)]));

/** What a request says and carries. */
async function open(body: Blob | null) {
  const text = (await body?.text()) ?? '';
  const end = text.indexOf('\n');
  return { ...JSON.parse(text.slice(0, end)), content: text.slice(end + 1) };
}

describe('the files of a package', () => {
  test('are those that the cards wait for, by name and size', async () => {
    const files = packageFiles(media({ 'cat.jpg': 'picture', '猫.mp3': 'sound', 'other.mp3': 'x' }));
    const cat: MissingFile = [1, PICTURE, 'cat.jpg', 7];
    const sound: MissingFile = [1, WORD, '猫.mp3', 0];
    expect(await files.here([cat, [2, SOUND, 'gone.mp3', 5], [3, SOUND, 'other.mp3', 900], sound])).toEqual([
      cat,
      sound,
    ]);
  });

  test('go one after another, after a line that says what each one is', async () => {
    const files = packageFiles(media({ 'cat.jpg': 'picture', '猫.mp3': 'sound' }));
    const { count, body } = await files.pack(
      [
        [1, PICTURE, 'cat.jpg', 7],
        [1, SOUND, '猫.mp3', 5],
      ],
      7,
    );
    expect(count).toBe(2);
    expect(await open(body)).toEqual({
      reader: 7,
      files: [
        [1, 0, 7],
        [1, 1, 5],
      ],
      content: 'picturesound',
    });
  });

  test('are sent in requests of a few megabytes, large pictures made smaller first', async () => {
    const files = packageFiles(media({ 'big.png': 9_000_000, 'long.mp3': 3_000_000, 'short.mp3': 10 }));
    const wanted: MissingFile[] = [
      [1, PICTURE, 'big.png', 9_000_000],
      [1, SOUND, 'long.mp3', 3_000_000],
      [2, SOUND, 'long.mp3', 3_000_000],
      [3, SOUND, 'short.mp3', 10],
    ];
    const { count, body } = await files.pack(wanted, 7);
    expect(count).toBe(3);
    expect((await open(body)).files).toEqual([
      [1, 0, 5],
      [1, 1, 3_000_000],
      [2, 1, 3_000_000],
    ]);
    const many = Array.from({ length: 500 }, (_, card): MissingFile => [card, SOUND, 'short.mp3', 10]);
    expect((await files.pack(many, 7)).count).toBe(OWN_BATCH_FILES);
  });

  test('are lighter when they are sounds that nobody compressed', async () => {
    const files = packageFiles(media({ 'line.wav': 1_234_567 }));
    const { body } = await files.pack([[1, SOUND, 'line.wav', 1_234_567]], 7);
    expect(await open(body)).toEqual({ reader: 7, files: [[1, 1, 5]], content: 'light' });
  });

  test('of the look of a card are made lighter by what they are, but for those of its template', async () => {
    const files = packageFiles(media({ 'cat.png': 2_000_000, '_paper.png': 2_000_000, 'line.wav': 1_234_567 }));
    const wanted = [...['cat.png', 'line.wav', '_paper.png'].entries()].map(
      ([at, name]): MissingFile => [at, LOOK_FILE, name, 0],
    );
    expect((await open((await files.pack(wanted, 7)).body)).files).toEqual([
      [0, 3, 5],
      [1, 3, 5],
      [2, 3, 2_000_000],
    ]);
  });

  test('never make a request that the server refuses, and the largest file goes alone', async () => {
    const files = packageFiles(media({ 'a.mp3': 3_900_000, 'b.mp3': MAX_OWN_FILE_BYTES }));
    const a: MissingFile = [1, SOUND, 'a.mp3', 0];
    const b: MissingFile = [2, SOUND, 'b.mp3', 0];
    expect((await files.pack([a, b], 7)).count).toBe(1);
    expect((await files.pack([b, a], 7)).count).toBe(1);
  });

  test('one that is too large or cannot be read goes empty, for its card to stop waiting', async () => {
    const files = packageFiles(
      new Map([
        ['huge.mp3', file(MAX_OWN_FILE_BYTES + 1)],
        ['bad.mp3', { size: 5, read: () => Promise.reject(new Error('wrong checksum')) }],
      ]),
    );
    const { count, body } = await files.pack(
      [
        [1, SOUND, 'huge.mp3', 0],
        [2, SOUND, 'bad.mp3', 5],
      ],
      7,
    );
    expect([count, (await open(body)).files]).toEqual([
      2,
      [
        [1, 1, 0],
        [2, 1, 0],
      ],
    ]);
  });

  test('stop when the browser cannot read the package any more', async () => {
    const moved = () => Promise.reject(new DOMException('The file was moved', 'NotReadableError'));
    const files = packageFiles(new Map([['a.mp3', { size: 5, read: moved }]]));
    await expect(files.pack([[1, SOUND, 'a.mp3', 5]], 7)).rejects.toThrow('moved');
  });
});

describe('the files of the open Anki', () => {
  const answers: Record<string, unknown> = { 'cat.jpg': btoa('picture'), 'が.mp3': btoa('sound'), 'gone.mp3': false };
  const ask = vi.fn(async (action: string, params?: Record<string, unknown>) =>
    // Names as a Mac has them.
    action === 'getMediaFilesNames'
      ? Object.keys(answers).map((name) => name.normalize('NFD'))
      : answers[String(params?.filename)],
  );

  test('are asked for by name, and one that is not the same any more is left out', async () => {
    const files = liveFiles(ask);
    const wanted: MissingFile[] = [
      [1, PICTURE, 'cat.jpg', 7],
      [1, SOUND, 'が.mp3', 0],
      [2, SOUND, 'never.mp3', 0],
    ];
    expect(await files.here(wanted)).toEqual(wanted.slice(0, 2));
    const { count, body } = await files.pack(
      [
        [1, PICTURE, 'cat.jpg', 7],
        [2, PICTURE, 'cat.jpg', 99],
        [3, SOUND, 'gone.mp3', 0],
        [1, SOUND, 'が.mp3', 0],
      ],
      7,
    );
    expect(count).toBe(4);
    expect(await open(body)).toEqual({
      reader: 7,
      files: [
        [1, 0, 7],
        [1, 1, 5],
      ],
      content: 'picturesound',
    });
    expect((await files.pack([[3, SOUND, 'gone.mp3', 0]], 7)).body).toBeNull();
  });
});
