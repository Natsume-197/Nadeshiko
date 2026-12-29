import { describe, expect, test } from 'vitest';
import { STUDY_TEXT_LIMITS } from '@brigadasos/nadeshiko-shared/study';
import { sentencesOf, sentencesOfFile } from './sentences';

describe('a plain text', () => {
  test('is cut where its sentences end, with the brackets they close', () => {
    expect(sentencesOf('吾輩は猫である。名前はまだ無い。\n「どこで生れたか！？」とんと見当がつかぬ')).toEqual([
      '吾輩は猫である。',
      '名前はまだ無い。',
      '「どこで生れたか！？」',
      'とんと見当がつかぬ',
    ]);
  });

  test('loses what is not Japanese, and the readings written beside a word', () => {
    expect(
      sentencesOf(
        'Chapter 1\n\n薔薇《ばら》の｜花《はな》［＃「花」に傍点］を食（た）べる。\r\n***\n彼(かれ)は（笑）と言った。',
      ),
    ).toEqual(['薔薇の花を食べる。', '彼は（笑）と言った。']);
  });

  test('without any full stop is still sent in pieces that fit, cut where it pauses', () => {
    const phrase = `${'猫'.repeat(200)}、`;
    const pieces = sentencesOf(phrase.repeat(6));
    expect(pieces.join('')).toBe(phrase.repeat(6));
    expect(pieces.map((piece) => piece.length)).toEqual([402, 402, 402]);
    const solid = sentencesOf('猫'.repeat(1201));
    expect(solid.map((piece) => piece.length)).toEqual([STUDY_TEXT_LIMITS.sentence, STUDY_TEXT_LIMITS.sentence, 201]);
  });
});

describe('subtitles', () => {
  test('SubRip: only what is said, two lines of one cue together', () => {
    const srt = [
      '\ufeff1',
      '00:00:01,000 --> 00:00:02,000',
      '（ひとり）おはよう',
      '<i>ございます</i>',
      '',
      '2',
      '00:00:03,000 --> 00:00:04,000',
      '♪〜',
      '',
      '3',
      '00:00:05,000 --> 00:00:06,000',
      '- 食(た)べる？',
      '- うん &amp; はい',
      '4',
      '00:00:07,000 --> 00:00:08,000',
      '{\\an8}[ドアの音] 行こう',
    ].join('\r\n');
    expect(sentencesOfFile(srt)).toEqual(['おはよう ございます', '食べる？ うん & はい', '行こう']);
  });

  test('WebVTT: without its header, its settings or its notes', () => {
    const vtt =
      'WEBVTT\n\nNOTE 日本語の字幕\n\nSTYLE\n::cue { }\n\nintro\n00:01.000 --> 00:02.000 align:start\n<v 山田><ruby>猫<rt>ねこ</rt></ruby>だ\n\n00:03.000 --> 00:04.000\n犬だ';
    expect(sentencesOfFile(vtt)).toEqual(['猫だ', '犬だ']);
  });

  test('ASS: the commas of what is said stay, and the shadow, the drawings and the notes do not count', () => {
    const ass = [
      '[Script Info]',
      'Title: 題名',
      '[V4+ Styles]',
      'Format: Name, Fontname',
      'Style: 普通,游ゴシック',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Comment: 0,0:00:00.00,0:00:01.00,普通,,0,0,0,,翻訳者の注',
      'Dialogue: 0,0:00:01.00,0:00:02.00,普通,山田,0,0,0,,{\\fad(100,100)}ねえ,\\N聞いて',
      'Dialogue: 1,0:00:01.00,0:00:02.00,影,山田,0,0,0,,{\\blur3}ねえ,\\N聞いて',
      'Dialogue: 0,0:00:03.00,0:00:04.00,普通,,0,0,0,,{\\p1}m 0 0 l 100 0{\\p0}',
    ].join('\n');
    expect(sentencesOfFile(ass)).toEqual(['ねえ, 聞いて']);
  });

  test('something said again later is another sentence', () => {
    const cue = (at: number, said: string) => `00:00:0${at}.000 --> 00:00:0${at + 1}.000\n${said}\n\n`;
    expect(sentencesOfFile(cue(1, 'はい') + cue(2, 'はい') + cue(3, '猫') + cue(4, 'はい'))).toEqual([
      'はい',
      '猫',
      'はい',
    ]);
  });

  test('a text that only mentions an arrow is a text', () => {
    expect(sentencesOfFile('猫 --> 犬。鳥。')).toEqual(['猫 --> 犬。', '鳥。']);
  });
});
