import { describe, expect, test } from 'vitest';
import { NotAZipError, openZip } from './unzip';
import { zipParts } from './zip';

const text = async (bytes: Promise<Uint8Array> | undefined) => new TextDecoder().decode(await bytes);
const file = (base64: string) => new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))]);

/** Two files, one deflated and one stored, with a comment at the end. Written by Python's zipfile. */
const PLAIN =
  'UEsDBBQAAAAIAAAAIVwlilvJBgAAACgAAAAHAAAAdW5vLnR4dEtMJA4AAFBLAwQUAAAIAAAAACFcQpil7wQAAAAEAAAABwAAAOeMqy50eHRuZWtvUEsB' +
  'AhQDFAAAAAgAAAAhXCWKW8kGAAAAKAAAAAcAAAAAAAAAAAAAAIABAAAAAHVuby50eHRQSwECFAMUAAAIAAAAACFcQpil7wQAAAAEAAAABwAAAAAAAAAA' +
  'AAAAgAErAAAA54yrLnR4dFBLBQYAAAAAAgACAGoAAABUAAAACQBhIGNvbW1lbnQ=';
/** The same two in the form a zip takes past 4 GB. */
const LARGE =
  'UEsDBC0AAAAIAAAAIVwlilvJ//////////8HABQAdW5vLnR4dAEAEAAoAAAAAAAAAAYAAAAAAAAAS0wkDgAAUEsDBC0AAAgAAAAAIVxCmKXv////////' +
  '//8HABQA54yrLnR4dAEAEAAEAAAAAAAAAAQAAAAAAAAAbmVrb1BLAQItAy0AAAAIAAAAIVwlilvJ//////////8HABQAAAAAAAAAAACAAQAAAAB1bm8u' +
  'dHh0AQAQACgAAAAAAAAABgAAAAAAAABQSwECLQMtAAAIAAAAACFcQpil7///////////BwAcAAAAAAAAAAAAgAH/////54yrLnR4dAEAGAAEAAAAAAAA' +
  'AAQAAAAAAAAAPwAAAAAAAABQSwYGLAAAAAAAAAAtAC0AAAAAAAAAAAACAAAAAAAAAAIAAAAAAAAAmgAAAAAAAAB8AAAAAAAAAFBLBgcAAAAAFgEAAAAA' +
  'AAABAAAAUEsFBgAAAAACAAIAmgAAAHwAAAAJAGEgY29tbWVudA==';

describe('a zip', () => {
  test.each([
    ['as most programs write it', PLAIN],
    ['larger than 4 GB', LARGE],
  ])('%s gives back its files', async (_, base64) => {
    const files = await openZip(file(base64));
    expect([...files.keys()]).toEqual(['uno.txt', '猫.txt']);
    expect(files.get('uno.txt')?.size).toBe(40);
    expect(await text(files.get('uno.txt')?.read())).toBe('a'.repeat(40));
    expect(await text(files.get('猫.txt')?.read())).toBe('neko');
  });

  test('written here can be read here', async () => {
    const data = new TextEncoder().encode('[]');
    const files = await openZip(new Blob(zipParts([{ name: 'media', data }])));
    expect(await text(files.get('media')?.read())).toBe('[]');
  });

  test.each([
    ['nothing', new Blob([])],
    ['a picture', new Blob(['\x89PNG and so on, long enough to hold the end of a zip'])],
    ['a zip cut short', file(PLAIN).slice(40)],
  ])('is not %s', async (_, blob) => {
    await expect(openZip(blob)).rejects.toThrow(NotAZipError);
  });
});
