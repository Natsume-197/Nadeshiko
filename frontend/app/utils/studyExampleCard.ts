import { newSchedule } from '@brigadasos/nadeshiko-shared/study';
import type { StudyCard } from '~/utils/study';

const MEDIA = {
  publicId: 'Uf5GRdNCX7N5',
  slug: 'spy-family-part-2',
  nameJa: 'SPY×FAMILY 第2クール',
  nameRomaji: 'SPY×FAMILY Part 2',
  nameEn: 'SPY x FAMILY Cour 2',
  airingFormat: 'TV',
  category: 'ANIME',
  coverUrl: 'https://cdn.nadeshiko.co/media/142838/cover.webp',
  episodeCount: 13,
  seasonYear: 2022,
};
const SEGMENT = {
  publicId: 'MBdMkfP4Xf1N',
  position: 950,
  status: 'ACTIVE',
  startTimeMs: 1233220,
  endTimeMs: 1235800,
  contentRating: 'SAFE',
  episode: 3,
  episodeTitle: null,
  externalVideoId: null,
  mediaPublicId: 'Uf5GRdNCX7N5',
  textJa: {
    content: '犬さんの名前はボンドにする',
    highlight: '<em>犬</em>さんの名前はボンドにする',
    tokens: [
      {
        s: '犬',
        d: '犬',
        r: 'イヌ',
        b: 0,
        e: 1,
        p: '名詞',
        posLabel: 'Noun',
        pt: 'noun',
        kind: 'word',
        f: [{ t: '犬', r: 'いぬ' }],
      },
      { s: 'さん', d: 'さん', r: 'サン', b: 1, e: 3, p: '接尾辞', posLabel: 'Suffix', pt: 'suf', kind: 'word' },
      { s: 'の', d: 'の', r: 'ノ', b: 3, e: 4, p: '助詞', posLabel: 'Particle', pt: 'prt', kind: 'function' },
      {
        s: '名前',
        d: '名前',
        r: 'ナマエ',
        b: 4,
        e: 6,
        p: '名詞',
        posLabel: 'Noun',
        pt: 'noun',
        kind: 'word',
        f: [{ t: '名前', r: 'なまえ' }],
      },
      { s: 'は', d: 'は', r: 'ハ', b: 6, e: 7, p: '助詞', posLabel: 'Particle', pt: 'prt', kind: 'function' },
      { s: 'ボンド', d: 'ボンド', r: 'ボンド', b: 7, e: 10, p: '名詞', posLabel: 'Noun', pt: 'noun', kind: 'word' },
      { s: 'に', d: 'に', r: 'ニ', b: 10, e: 11, p: '助詞', posLabel: 'Particle', pt: 'prt', kind: 'function' },
      { s: 'する', d: 'する', r: 'スル', b: 11, e: 13, p: '動詞', posLabel: 'Verb', pt: 'verb', kind: 'word' },
    ],
  },
  textEn: { content: "Mister Dog's name is Bond!", isMachineTranslated: false, highlight: null },
  textEs: { content: 'Al perrito lo llamaré Bond.', isMachineTranslated: false, highlight: null },
};
const FILE = 'https://cdn.nadeshiko.co/media/142838/3/3e4563da8e';
const WORD = {
  id: 'jmdict:1258330',
  headword: '犬',
  reading: 'イヌ',
  common: true,
  name: false,
  sourceId: '1258330',
  dictionary: 'jmdict',
  jlpt: 'N5',
  frequency: 1255,
  furigana: [{ ruby: 'いぬ', text: '犬' }],
  pitch: [{ downstep: 2 }],
  forms: [
    { text: 'いぬ', script: 'kana', common: true },
    { text: '犬', script: 'kanji', common: true, frequency: 1282, share: 1 },
  ],
};
const SENSE = {
  position: 0,
  tags: [{ category: 'partOfSpeech', code: 'n', label: 'noun (common) (futsuumeishi)' }],
  examples: [{ ja: '彼女は吠える犬を怖がる。', en: 'She is afraid of barking dogs.', text: '犬' }],
};

/** The card of `STUDY_EXAMPLE`, whole: what a session would bring of it, to try the designs on. `meaning` is in the
 * language of the reader. */
export const studyExampleCard = (meaning: string): StudyCard =>
  ({
    key: '1258330:いぬ:reading',
    deck: null,
    source: null,
    schedule: newSchedule(Date.now()),
    word: {
      ...WORD,
      entries: [
        {
          dictionary: 'jmdict',
          dictionaryName: 'JMdict',
          senses: [{ ...SENSE, definitions: [{ lang: 'en', text: meaning }] }],
        },
      ],
    },
    scene: {
      segment: { ...SEGMENT, urls: { imageUrl: `${FILE}.webp`, audioUrl: `${FILE}.mp3`, videoUrl: `${FILE}.mp4` } },
      media: MEDIA,
      wordTokens: [0],
      unknown: 0,
    },
    own: null,
    look: null,
    wordSound: null,
    ambiguous: false,
    slipping: false,
    failed: 0,
    pinned: false,
    meaning: null,
    note: null,
  }) as unknown as StudyCard;
