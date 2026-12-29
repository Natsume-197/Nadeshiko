// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SearchResult } from '~/types/search';
import type { MinedWord } from '~/utils/ankiWord';

const fetchAttenuatedAudio = vi.fn(async (_url: string | Blob, _gain: number) => new Blob(['quiet']));
vi.mock('~/utils/media', async (original) => ({
  ...(await original<typeof import('~/utils/media')>()),
  fetchAttenuatedAudio: (url: string | Blob, gain: number) => fetchAttenuatedAudio(url, gain),
}));

import { noteFields, noteFiles, sentenceAudio } from './ankiNote';

const sentence = {
  segment: {
    publicId: 'abc123',
    urls: { imageUrl: 'https://cdn.test/abc123.webp', audioUrl: 'https://cdn.test/abc123.mp3' },
    startTimeMs: 61_000,
    textJa: { content: '猫が<好き>だ。', tokens: [] },
    textEn: { content: 'I like cats & dogs.' },
    textEs: { content: '' },
  },
  media: {
    publicId: 'm1',
    slug: 'neko',
    segmentCount: 1,
    category: 'ANIME',
    nameRomaji: 'Neko',
    nameEn: 'Cat',
    nameJa: '猫',
  },
} as unknown as SearchResult;
const word = {
  word: '猫',
  reading: 'ねこ',
  definition: '<ul><li>cat</li></ul>',
  definitionFirst: 'cat',
  definitionsByDictionary: { Jitendex: '<p>cat</p>' },
  frequency: '1 & 2',
  audioUrl: 'https://cdn.test/neko.mp3',
  audioFilename: 'neko.mp3',
} as unknown as MinedWord;
const content = { sentence, word, mediaTitle: 'Cat & co' };
const filled = (value: string, more: Partial<typeof content> = {}, names = {}) =>
  noteFields([{ key: 'Field', value }], { ...content, ...more } as typeof content, names).Field;

beforeEach(() => fetchAttenuatedAudio.mockClear());

describe('the fields of a note', () => {
  test('plain text is escaped, and what is markup already stays so', () => {
    expect(filled('{word} ({word-frequency})')).toBe('猫 (1 &amp; 2)');
    expect(filled('{definition}')).toBe('<ul><li>cat</li></ul>');
    expect(filled('{definition:Jitendex}')).toBe('<p>cat</p>');
  });

  test('one where nothing has anything to say is left as it was', () => {
    expect(filled('{word-pitch-num}')).toBeUndefined();
    expect(filled('')).toBeUndefined();
    expect(filled('only text')).toBeUndefined();
    // Something does have it, so the rest is written around it.
    expect(filled('{word-pitch-num}|{word}')).toBe('|猫');
  });

  test('is cleared when the reader says so, or when the dictionary does not have the word', () => {
    expect(filled('{empty}')).toBe('');
    expect(filled('{definition:Another}')).toBe('');
  });

  test('without a word, one that asks for it is not touched, not even by half', () => {
    const lone = { word: null } as unknown as Partial<typeof content>;
    expect(filled('{content_en_text}{definition}', lone)).toBeUndefined();
    expect(filled('{definition:Jitendex}', lone)).toBeUndefined();
    expect(filled('{empty}', lone)).toBe('');
  });

  test('names a file only when there is one', () => {
    expect(filled('{word-audio}', {}, { 'word-audio': 'neko.mp3' })).toBe('[sound:neko.mp3]');
    expect(filled('{word-audio}', {}, { 'word-audio': null })).toBeUndefined();
    expect(filled('{sentence-audio}', {}, { audio: 'abc123.mp3' })).toContain('[sound:abc123.mp3]');
    expect(filled('{image}', {}, { image: null })).toBeUndefined();
  });
});

describe('the files of a note', () => {
  const fields = (value: string) => ({ fields: [{ key: 'Field', value }] });

  test('are only those that the fields ask for', async () => {
    expect(await noteFiles(fields('{word}'), content)).toEqual({ image: null, audio: null, 'word-audio': null });
    expect(await noteFiles(fields('{image}{sentence-audio}{word-audio}'), content)).toEqual({
      image: { name: 'abc123.webp', url: 'https://cdn.test/abc123.webp' },
      audio: { name: 'abc123.mp3', url: 'https://cdn.test/abc123.mp3' },
      'word-audio': { name: 'neko.mp3', url: 'https://cdn.test/neko.mp3' },
    });
    expect((await noteFiles(fields('{word-audio}'), { ...content, word: null }))['word-audio']).toBeNull();
  });

  test('a lower volume is another file, made here', async () => {
    const audio = await sentenceAudio(sentence, 50);
    expect(audio?.name).toMatch(/^abc123.*\.wav$/);
    expect(audio && 'data' in audio && atob(audio.data ?? '')).toBe('quiet');
    fetchAttenuatedAudio.mockRejectedValueOnce(new Error('no sound'));
    // Neither the louder one nor none is what they asked for.
    await expect(sentenceAudio(sentence, 50)).rejects.toThrow('no sound');
  });

  test('joined to its neighbours, it is the sound of all of them, lighter when it travels', async () => {
    const joined = { ...sentence, blobAudio: new Blob(['joined']), blobAudioUrl: 'blob:1' } as unknown as SearchResult;
    const here = await sentenceAudio(joined, undefined);
    expect(here?.name).toBe('abc123.wav');
    expect(here && 'data' in here && atob(here.data ?? '')).toBe('joined');
    expect(fetchAttenuatedAudio).not.toHaveBeenCalled();
    const travels = await sentenceAudio(joined, undefined, true);
    expect(travels && 'data' in travels && atob(travels.data ?? '')).toBe('quiet');
  });

  test('a sentence without sound has none', async () => {
    const mute = {
      segment: { ...sentence.segment, urls: { imageUrl: 'x' } },
      media: sentence.media,
    } as unknown as SearchResult;
    expect(await sentenceAudio(mute, 50)).toBeNull();
  });
});
