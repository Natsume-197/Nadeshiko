import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { lookupOf, manyWords, storeWords } from '../study/import/files';

const { pickScenes } = vi.hoisted(() => ({ pickScenes: vi.fn() }));
vi.mock('@app/services/study/scenes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/study/scenes')>()),
  pickScenes,
}));

import type { User } from '@app/models';
import { otherScenes } from '@app/services/anki/scenes';
import type { StudyScene } from '@app/services/study/scenes';
import { config } from '@config/config';

setupTestSuite();

const [CAT, DOG] = manyWords(2);
const LOOKUP = lookupOf([CAT, DOG]);

const token = (s: string, b: number, reading?: string) => ({
  s,
  b,
  e: b + s.length,
  ...(reading && { f: [{ t: s, r: reading }] }),
});
/** 猫がいる。 with its word marked. */
const scene = (more: { segment?: object; media?: object } = {}): StudyScene =>
  ({
    segment: {
      publicId: 'Seg123',
      episode: 3,
      startTimeMs: 724_000,
      textJa: {
        content: '猫がいる。',
        tokens: [token('猫', 0, 'ねこ'), token('が', 1), token('いる', 2), token('。', 4)],
      },
      textEn: { content: 'There is a cat.' },
      textEs: { content: 'Hay un gato.' },
      urls: { imageUrl: 'https://cdn.test/Seg123.webp', audioUrl: 'https://cdn.test/Seg123.mp3' },
      ...more.segment,
    },
    media: {
      nameEn: 'The Cat',
      nameRomaji: 'Neko',
      nameJa: '猫',
      category: 'ANIME',
      airingFormat: 'TV',
      ...more.media,
    },
    wordTokens: [0],
    unknown: 0,
  }) as unknown as StudyScene;

let reader: User;
const ask = (more: Partial<Parameters<typeof otherScenes>[2]> = {}) =>
  otherScenes(TestDataSource, reader, { word: CAT.text, exclude: [], limit: 2, locale: 'es', ...more }, LOOKUP);
const found = (...scenes: StudyScene[]) =>
  pickScenes.mockImplementation(async (_db, [{ key }]) => new Map([[key, scenes]]));

beforeEach(async () => {
  await storeWords([CAT, DOG]);
  ({ regular: reader } = (await seedCoreFixtures()).users);
  reader.preferences = {};
  found(scene());
});

describe('other scenes for a card of Anki', () => {
  it('come ready to be shown and to be put in the note', async () => {
    const { scenes, why } = await ask();
    expect(why).toBeNull();
    expect(scenes).toEqual([
      {
        id: 'Seg123',
        sentence: '<b>猫</b>がいる。',
        reading: '<b>猫[ねこ]</b>がいる。',
        translations: { es: 'Hay un gato.' },
        title: 'The Cat',
        episode: 3,
        chapter: null,
        time: '0:12:04',
        url: `${config.BASE_URL}/sentence/Seg123`,
        picture: 'Seg123.webp',
        sound: 'Seg123.mp3',
        values: expect.objectContaining({
          'sentence-jp': '<div>猫がいる。</div>',
          content_jp_highlight: '<div><b class="nd-target">猫</b>がいる。</div>',
          image: '<img src="Seg123.webp">',
          'sentence-audio': '[sound:Seg123.mp3]',
          'sentence-es': '<div>Hay un gato.</div>',
        }),
        media: [
          { name: 'Seg123.webp', url: 'https://cdn.test/Seg123.webp' },
          { name: 'Seg123.mp3', url: 'https://cdn.test/Seg123.mp3' },
        ],
      },
    ]);
  });

  it('are asked for the word of the card, with the ones already seen last', async () => {
    const media = await TestDataSource.query('SELECT id, public_id FROM "Segment" LIMIT 1');
    await ask({ exclude: ['Other1', ...media.map((row: { public_id: string }) => row.public_id)], limit: 4 });
    const [, [request], { user }] = pickScenes.mock.lastCall ?? [];
    expect(request).toMatchObject({ wordId: CAT.id, count: 4, recent: media.map((row: { id: number }) => row.id) });
    expect(user).toBe(reader);
  });

  it('never repeat one that is on the screen', async () => {
    found(scene(), scene({ segment: { publicId: 'Seg456' } }));
    expect((await ask({ exclude: ['Seg123'] })).scenes.map(({ id }) => id)).toEqual(['Seg456']);
    found(scene());
    expect(await ask({ exclude: ['Seg123'] })).toEqual({ scenes: [], why: null });
  });

  it('say when the dictionary does not have the word', async () => {
    expect(await ask({ word: 'ぬるぽがっ' })).toEqual({ scenes: [], why: 'unknown' });
    expect(pickScenes).not.toHaveBeenCalled();
  });

  it.each([
    [{}, ['The Cat', 'es']],
    [{ mediaNameLanguage: 'ROMAJI', translationLanguages: ['EN', 'ES'] }, ['Neko', 'en,es']],
    [{ mediaNameLanguage: 'JAPANESE', translationLanguages: [] }, ['猫', '']],
  ])('follow what the reader has set on the site: %j', async (preferences, expected) => {
    reader.preferences = preferences as User['preferences'];
    const [{ title, translations }] = (await ask()).scenes;
    expect([title, Object.keys(translations).join()]).toEqual(expected);
  });

  it('take another name of the title when the wanted one is empty', async () => {
    found(scene({ media: { nameEn: ' ', nameRomaji: '' } }));
    expect((await ask()).scenes[0].title).toBe('猫');
  });

  it('have no episode in a film, and the name of the chapter in a book', async () => {
    found(scene({ media: { airingFormat: 'MOVIE' } }));
    expect((await ask()).scenes[0]).toMatchObject({ episode: null, chapter: null });
    found(scene({ media: { category: 'AUDIOBOOK' }, segment: { episodeTitle: '3 雨の日' } }));
    const [{ episode, chapter }] = (await ask()).scenes;
    expect([episode, chapter]).toEqual([3, expect.stringContaining('雨の日')]);
  });
});
