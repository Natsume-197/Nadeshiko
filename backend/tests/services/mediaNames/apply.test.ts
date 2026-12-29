import { describe, expect, it } from 'vitest';
import { applyNames, type TitleName, undoNames, withoutRaw } from '@app/services/mediaNames/apply';
import { parsed } from '../../helpers/nameFixtures';

const list = (...names: TitleName[]) => new Map(names.map((name) => [name.surface, name]));
const light: TitleName = { surface: '月', reading: 'らいと', key: '=light', meanings: ['moon', 'month'] };
const teruhashi: TitleName = { surface: '照橋', reading: 'てるはし' };
const said = (english: string, spanish = english) => ({ english, spanish });
const words = (tokens: ReturnType<typeof parsed>) => tokens.map(({ s, r }) => `${s}:${r}`).join(' ');

describe('applying a title’s names', () => {
  it('reads a name as the title does, with its furigana, and marks it as a name', () => {
    const [token] = applyNames(parsed('月:ツキ は:ハ'), list(light), said('Light is here.', 'Light está aquí.'));
    expect(token).toMatchObject({
      s: '月',
      d: '月',
      r: 'ライト',
      b: 0,
      e: 1,
      posLabel: 'Proper noun',
      pt: 'noun',
      f: [{ t: '月', r: 'らいと' }],
    });
  });

  it('joins a name the parser cut, and keeps its pieces for search to highlight', () => {
    const tokens = applyNames(parsed('照:テル 橋:ハシ さん:サン'), list(teruhashi), said('Teruhashi!'));
    expect(words(tokens)).toBe('照橋:テルハシ さん:サン');
    expect(tokens[0]).toMatchObject({
      b: 0,
      e: 2,
      parts: [
        { s: '照', b: 0, e: 1 },
        { s: '橋', b: 1, e: 2 },
      ],
      f: [{ t: '照橋', r: 'てるはし' }],
    });
    expect(tokens[1]?.b).toBe(2);
  });

  it('parts a name from the さん the parser took for a verb ending', () => {
    const misa: TitleName = { surface: '海砂', reading: 'みさ' };
    const tokens = parsed('また:マタ 海砂さん:ウミスナサン:inflected です:デス');
    const applied = applyNames(tokens, list(misa), said('Misa again.'));
    expect(words(applied)).toBe('また:マタ 海砂:ミサ さん:サン です:デス');
    expect(applied.map(({ b, e }) => [b, e])).toEqual([
      [0, 2],
      [2, 4],
      [4, 6],
      [6, 8],
    ]);
    expect(undoNames(applied)).toEqual(tokens);
    expect(withoutRaw(applied).some((token) => 'raw' in token)).toBe(false);
    // A word with its own さん or 様 is not the name.
    const king = parsed('王様:オウサマ');
    expect(applyNames(king, list({ surface: '王', reading: 'わん' }), said('The king.'))).toEqual(king);
  });

  it('prefers the longest name, and joins only what touches', () => {
    const names = list(teruhashi, { surface: '橋', reading: 'きょう' });
    expect(words(applyNames(parsed('照:テル 橋:ハシ'), names, said('')))).toBe('照橋:テルハシ');
    const apart = parsed('照:テル 橋:ハシ').map((token, i) => ({ ...token, b: i * 3, e: i * 3 + 1 }));
    expect(words(applyNames(apart, names, said('')))).toBe('照:テル 橋:キョウ');
  });

  it('leaves the ordinary word alone where the translation says it and not the name', () => {
    const moon = parsed('月:ツキ が:ガ');
    expect(words(applyNames(moon, list(light), said('The moon is out.', 'Sale la luna.')))).toBe('月:ツキ が:ガ');
    expect(words(applyNames(moon, list(light), said('So Light saw the moon.', 'Y Light vio la luna.')))).toBe(
      '月:ライト が:ガ',
    );
    // A translation that says neither: nearly every 月 of this title is Light.
    expect(words(applyNames(moon, list(light), said('He is out.', 'Salió.')))).toBe('月:ライト が:ガ');
  });

  it('does not take a month for a name, but does when the parser reads it as one', () => {
    const translations = said('In March', 'En marzo');
    expect(words(applyNames(parsed('3:サン 月:ガツ'), list(light), translations))).toBe('3:サン 月:ガツ');
    expect(words(applyNames(parsed('三月:サンガツ:counter'), list(light), translations))).toBe('三月:サンガツ');
    expect(words(applyNames(parsed('おい:オイ 月:ガツ'), list(light), said('Hey!', '¡Eh!')))).toBe(
      'おい:オイ 月:ライト',
    );
  });

  it('reads a name another way only where a translation says that and none the usual one', () => {
    const nagomi: TitleName = { surface: '和', reading: 'なごみ', key: 'nagomi', also: ['かず'] };
    const read = (tokens: string, english: string, spanish: string) =>
      words(applyNames(parsed(tokens), list(nagomi), said(english, spanish)));
    expect(read('和:ワ 君:クン', 'Be happy.', 'Sé feliz, Kazu.')).toBe('和:カズ 君:クン');
    expect(read('和:ワ さん:サン', 'She is here.', 'Está aquí.')).toBe('和:ナゴミ さん:サン');
    expect(read('和:ワ さん:サン', 'Nagomi told Kazu.', 'Nagomi se lo dijo a Kazu.')).toBe('和:ナゴミ さん:サン');
    // Already read so: the parser's own word stays.
    expect(applyNames(parsed('和:カズ'), list(nagomi), said('Kazu!', '¡Kazu!'))).toEqual(parsed('和:カズ'));
  });

  it('keeps the parser’s own spelling of a long vowel, unless a person set the reading', () => {
    const tokens = parsed('裕子:ユウコ');
    const yuko: TitleName = { surface: '裕子', reading: 'ゆこ' };
    expect(applyNames(tokens, list(yuko), said('Yuko'))).toEqual(tokens);
    expect(words(applyNames(tokens, list({ ...yuko, manual: true }), said('Yuko')))).toBe('裕子:ユコ');
  });

  it('starts from what the parser said, so it can be run again, changed or undone', () => {
    const tokens = parsed('照:テル 橋:ハシ と:ト 月:ツキ');
    const translations = said('Teruhashi and Light', 'Teruhashi y Light');
    const applied = applyNames(tokens, list(teruhashi, light), translations);
    expect(undoNames(applied)).toEqual(tokens);
    expect(applyNames(applied, list(teruhashi, light), translations)).toEqual(applied);
    expect(applyNames(applied, list(teruhashi), translations)).toEqual(
      applyNames(tokens, list(teruhashi), translations),
    );
    expect(applyNames(applied, undefined, translations)).toEqual(tokens);
    expect(tokens).toEqual(parsed('照:テル 橋:ハシ と:ト 月:ツキ'));
  });

  it('shows readers the name without the parser’s version of it', () => {
    const shown = withoutRaw(applyNames(parsed('照:テル 橋:ハシ'), list(teruhashi), said('')));
    expect(shown).toHaveLength(1);
    expect(shown[0]).not.toHaveProperty('raw');
  });
});
