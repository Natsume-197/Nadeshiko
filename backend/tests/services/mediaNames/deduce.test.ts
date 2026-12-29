import { describe, expect, it } from 'vitest';
import { findNames, lookupsFor, readTitle, type TitleInput, type TitleSentence } from '@app/services/mediaNames/deduce';
import type { NameDictionary } from '@app/services/mediaNames/dictionary';
import type { CatalogueCharacter } from '@app/services/mediaNames/readings';
import { dictionary, filler, sentence } from '../../helpers/nameFixtures';

const times = (n: number, one: () => TitleSentence): TitleSentence[] => Array.from({ length: n }, one);

function find(sentences: TitleSentence[], over: Partial<TitleInput> = {}, words: NameDictionary = dictionary()) {
  const input = { sentences: [...sentences, ...filler(60)], characters: [], translatedByPeople: true, ...over };
  const names = findNames(input, readTitle(input.sentences), words);
  return new Map(names.map((name) => [name.surface, name]));
}

const yagami: CatalogueCharacter = { native: '夜神月', first: 'Light', last: 'Yagami' };
const teruhashi: CatalogueCharacter = { native: '照橋心美', first: 'Kokomi', last: 'Teruhashi' };
const hikaru = () => sentence('光:ヒカリ さん:サン', 'It is Hikaru.', 'Es Hikaru.');

describe('finding a title’s names', () => {
  it('reads a name as both translations write it', () => {
    expect(find(times(5, hikaru)).get('光')).toMatchObject({
      reading: 'ひかる',
      source: 'translation',
      review: null,
      meanings: ['light'],
      sentences: 5,
      supported: 5,
      wrong: 5,
    });
  });

  it('finds nothing in a word both languages translate', () => {
    expect(find(times(5, () => sentence('月:ツキ が:ガ', 'See the Moon.', 'Mira la Luna.'))).has('月')).toBe(false);
  });

  it('finds nothing in a name that is said all over the title', () => {
    const everywhere = times(40, () => sentence('ええ:エエ', 'Yes, Hikaru.', 'Sí, Hikaru.'));
    expect(find([...times(5, hikaru), ...everywhere]).has('光')).toBe(false);
  });

  it('leaves for review a name whose word the translations often mean', () => {
    const light = times(3, () => sentence('光:ヒカリ が:ガ', 'There is a light.', 'Hay una luz.'));
    expect(find([...times(5, hikaru), ...light]).get('光')?.review).toBe('ordinary-word');
  });

  it('believes a name written as an English word only when the catalogue has it', () => {
    const said = times(6, () => sentence('月:ツキ 君:クン', 'It is Light.', 'Es Light.'));
    expect(find(said).get('月')).toMatchObject({ reading: 'らいと', review: 'little-evidence' });
    const listed = find(said, { characters: [yagami] }).get('月');
    expect(listed).toMatchObject({ reading: 'らいと', key: '=light', source: 'both', review: null });
    expect(listed?.meanings).toEqual(['moon', 'month']);
  });

  it('leaves for review what the catalogue reads another way', () => {
    const characters = [{ native: '光', first: 'Hikari', last: null }];
    expect(find(times(5, hikaru), { characters }).get('光')).toMatchObject({ review: 'disagreement' });
  });

  it('notes the other reading a nickname gives the same spelling', () => {
    const nickname = times(3, () => sentence('光:ヒカリ 君:クン', 'Come, Hikari-kun.', 'Ven, Hikari.'));
    expect(find([...times(8, hikaru), ...nickname]).get('光')).toMatchObject({ reading: 'ひかる', also: ['ひかり'] });
    // Somebody else's name: it is said mostly where the spelling is not.
    const other = times(12, () => sentence('来る:クル', 'Here comes Hikari.', 'Ahí viene Hikari.'));
    expect(find([...times(8, hikaru), ...nickname, ...other]).get('光')?.also).toEqual([]);
  });

  it('takes a name from the catalogue alone when it is nothing but a name', () => {
    const characters = [yagami, { native: '歩', first: 'Ayumu', last: null }];
    const names = find([sentence('夜:ヨル 神:カミ が:ガ', 'He is.', 'Es él.'), sentence('歩:ホ', 'One.', 'Uno.')], {
      characters,
    });
    expect(names.get('夜神')).toMatchObject({ reading: 'やがみ', source: 'catalogue', review: null, wrong: 1 });
    expect(names.get('歩')).toMatchObject({ reading: 'あゆむ', review: 'catalogue-only' });
  });

  it('leaves for review what only machine translations say', () => {
    expect(find(times(5, hikaru), { translatedByPeople: false }).get('光')?.review).toBe('machine-translated');
  });

  it('leaves for review a spelling with several readings that are written alike', () => {
    const yuko = times(5, () => sentence('裕子:ヒロコ', 'It is Yuko.', 'Es Yuko.'));
    expect(find(yuko).get('裕子')?.review).toBe('uncertain-reading');
  });

  it('does not give a piece the reading of the whole name', () => {
    const names = find(times(5, () => sentence('湊:ミナト 崎:サキ', 'It is Minatozaki.', 'Es Minatozaki.')));
    expect(names.has('湊')).toBe(false);
    expect(names.get('湊崎')).toMatchObject({ reading: 'みなとざき', review: null });
  });

  describe('a name in no dictionary', () => {
    const teru = () => sentence('照:テル 橋:ハシ さん:サン', 'It is Teruhashi.', 'Es Teruhashi.');

    it('is read as its kanji are read, if that is what the translations write', () => {
      expect(find(times(5, teru)).get('照橋')).toMatchObject({ reading: 'てるはし', review: null, wrong: 5 });
    });

    it('comes from the catalogue with a single sentence', () => {
      const names = find([teru()], { characters: [teruhashi] });
      expect(names.get('照橋')).toMatchObject({ reading: 'てるはし', source: 'catalogue', review: null });
      expect(find(times(5, teru), { characters: [teruhashi] }).get('照橋')?.source).toBe('both');
    });

    it('takes the usual reading of a kanji over one that only shortens its vowel', () => {
      const names = find(times(5, () => sentence('燃:モエ 堂:ドウ', 'It is Nendo.', 'Es Nendo.')));
      expect(names.get('燃堂')).toMatchObject({ reading: 'ねんどう', review: null });
    });

    it('is not believed when two kanji would share a vowel, which may be neither’s', () => {
      const names = find(times(5, () => sentence('乃:ノ 音:オト 子:コ', 'It is Nonko.', 'Es Nonko.')));
      expect(names.get('乃音子')?.review ?? 'uncertain-reading').toBe('uncertain-reading');
    });

    it('does not take in the kanji beside it', () => {
      const wado = times(5, () => sentence('和:ワ 道:ドウ 一:イチ', 'It is Wado Ichimonji.', 'Es Wado Ichimonji.'));
      expect(find(wado).has('和道一')).toBe(false);
      const kanna = times(5, () => sentence('橋:ハシ 環奈:カンナ', 'It is Kanna.', 'Es Kanna.'));
      expect(find(kanna).has('橋環奈')).toBe(false);
    });

    it('is left for review when the same kanji always follows it: the name is longer', () => {
      const words = dictionary({ kanji: new Map([...dictionary().kanji].filter(([kanji]) => kanji !== '美')) });
      const names = find(
        times(5, () => sentence('照:テル 橋:ハシ 美:ミ', 'It is Teruhashi.', 'Es Teruhashi.')),
        {},
        words,
      );
      expect(names.get('照橋')?.review).toBe('piece');
    });
  });

  it('ignores a catalogue’s description of somebody', () => {
    const characters = [{ native: '照橋', first: 'Teru Hashi', last: null }];
    expect(find([sentence('照:テル 橋:ハシ', 'It is.', 'Es.')], { characters }).size).toBe(0);
  });

  it('asks the dictionaries only about spellings that come back, and the characters’', () => {
    const title = readTitle([hikaru(), hikaru(), sentence('歩:ホ', 'One.', 'Uno.')]);
    const { spellings, englishWords } = lookupsFor(title, [yagami]);
    expect(spellings).toEqual(expect.arrayContaining(['光', '夜神', '月']));
    expect(spellings).not.toContain('歩');
    expect(englishWords).toEqual(expect.arrayContaining(['hikaru', 'light', 'yagami']));
  });
});
