import type { SlimToken } from '@app/models/Segment';
import type { NameDictionary } from '@app/services/mediaNames/dictionary';
import type { TitleSentence } from '@app/services/mediaNames/deduce';

/** A sentence as the parser cuts it: `月:ツキ が:ガ 出:デ`. A space separates words; the sentence has none. */
export function parsed(words: string): SlimToken[] {
  let at = 0;
  return words
    .split(' ')
    .filter(Boolean)
    .map((word) => {
      const [s = '', r = s, kind = 'word'] = word.split(':');
      const token: SlimToken = { s, d: s, r, b: at, e: at + s.length, p: '名詞', kind, posLabel: 'Noun', pt: 'noun' };
      at = token.e;
      return token;
    });
}

export const sentence = (words: string, english: string, spanish = english): TitleSentence => ({
  tokens: parsed(words),
  english,
  spanish,
});

/** Sentences with no name in them, so that a name is likelier where it belongs than in the rest of the title. */
export const filler = (n: number): TitleSentence[] =>
  Array.from({ length: n }, (_, i) => sentence('今日:キョウ は:ハ', `Today ${i} is fine.`, `Hoy ${i} va bien.`));

const shares = (readings: Record<string, number>) => new Map(Object.entries(readings));

export function dictionary(over: Partial<NameDictionary> = {}): NameDictionary {
  return {
    names: new Map([
      ['月', ['つき', 'らいと', 'るな']],
      ['夜神', ['やがみ']],
      ['光', ['ひかり', 'ひかる']],
      ['裕子', ['ひろこ', 'ゆうこ', 'ゆこ']],
      ['歩', ['あゆみ', 'あゆむ']],
      ['湊', ['みなと', 'みなとざき']],
      ['湊崎', ['みなとざき']],
      ['環奈', ['かんな']],
    ]),
    words: new Map([
      ['月', ['つき']],
      ['光', ['ひかり']],
      ['歩', ['ほ']],
    ]),
    meanings: new Map([
      ['月', ['moon', 'month']],
      ['光', ['light']],
      ['歩', ['step']],
    ]),
    loanwords: new Map([['らいと', ['light', 'right']]]),
    kanji: new Map([
      ['照', shares({ てる: 0.6, しょう: 0.4 })],
      ['橋', shares({ はし: 0.7, ばし: 0.2, きょう: 0.1 })],
      ['心', shares({ ここ: 0.5, しん: 0.5 })],
      ['美', shares({ み: 0.9, び: 0.1 })],
      ['燃', shares({ ねん: 0.5, もえ: 0.5 })],
      ['堂', shares({ どう: 0.98, ど: 0.02 })],
      ['乃', shares({ の: 1 })],
      ['音', shares({ おん: 0.5, ね: 0.5 })],
      ['子', shares({ こ: 0.95, ご: 0.05 })],
      ['和', shares({ わ: 0.6, かず: 0.4 })],
      ['道', shares({ どう: 0.5, みち: 0.5 })],
      ['一', shares({ いち: 0.9, う: 0.1 })],
    ]),
    ...over,
  };
}
