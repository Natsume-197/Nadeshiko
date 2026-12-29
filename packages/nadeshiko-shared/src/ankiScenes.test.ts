import { describe, expect, test } from 'vitest';
import { wordOf } from './ankiCards';
import { isWithoutMedia, sceneReader, withoutCommon } from './ankiScenes';

/** Reads notes of one kind. `wordField` has the word, and `sizes` are the files that came with them. */
function read(
  notes: ReadonlyArray<Record<string, string>>,
  wordField: string,
  sizes: Record<string, number> | null = null,
) {
  const fields = Object.keys(notes[0] ?? {});
  const samples = notes.map((note) => fields.map((field) => note[field] ?? ''));
  const wordAt = fields.indexOf(wordField);
  const sceneOf = sceneReader({ fields, samples }, wordAt);
  return samples.map((values) =>
    sceneOf(values, wordOf(values[wordAt] ?? '').word, (name) => (sizes ? sizes[name] : 0)),
  );
}
const image = (name: string) => `<img src="${name}">`;

describe('the decks readers have', () => {
  test('one of the usual designs for mining, with everything', () => {
    const [scene] = read(
      [
        {
          Expression: '食べる',
          ExpressionFurigana: '食[た]べる',
          ExpressionReading: 'たべる',
          ExpressionAudio: '[sound:yomitan_audio_食べる_2024-05-01.mp3]',
          SelectionText: '',
          MainDefinition: `<ol><li>to eat</li></ol>${image('yomitan_dictionary_media_1_食.png')}`,
          DefinitionPicture: image('meal.jpg'),
          Sentence: 'もう朝ご飯を<b>食べた</b>&nbsp;の？<br>早いね。',
          SentenceFurigana: '',
          SentenceAudio: '[sound:show_00.12.05.123-00.12.07.456.opus]',
          Picture: image('show_00.12.06.webp'),
          IsSentenceCard: 'x',
          IsAudioCard: '',
        },
      ],
      'Expression',
    );
    expect(scene).toEqual({
      sentence: 'もう朝ご飯を食べた の？ 早いね。',
      marked: [6, 9],
      picture: ['show_00.12.06.webp', 0],
      sound: ['show_00.12.05.123-00.12.07.456.opus', 0],
      wordSound: ['yomitan_audio_食べる_2024-05-01.mp3', 0],
    });
  });

  test('one for beginners, with what each sentence means', () => {
    const [scene] = read(
      [
        {
          Word: '私',
          'Word Reading': 'わたし',
          'Word Meaning': 'I, me',
          'Word Audio': '[sound:a.mp3]',
          Sentence: '<b>私</b>はアンです。',
          'Sentence Meaning': '<b>I</b> am <i>Ann</i>.',
          'Sentence Furigana': '<b> 私[わたし]</b>はアンです。',
          'Sentence Audio': '[sound:b.mp3]',
          Picture: '',
        },
      ],
      'Word',
      { 'a.mp3': 9_000, 'b.mp3': 20_000 },
    );
    expect(scene).toEqual({
      sentence: '私はアンです。',
      marked: [0, 1],
      translation: 'I am Ann.',
      sound: ['b.mp3', 20_000],
      wordSound: ['a.mp3', 9_000],
    });
  });

  test('an older one, where the field with the sentence is called something else', () => {
    const [scene] = read(
      [
        {
          Expression: 'そこに行くには一時間かかります。',
          'Vocabulary-Kanji': '行く',
          'Vocabulary-Audio': '[sound:v1.mp3]',
          Reading: 'そこに 行[い]くには',
          'Sentence-Kana': 'そこにいくにはいちじかんかかります。',
          'Sentence-English': 'It takes an hour to get there.',
          'Sentence-Clozed': 'そこに＿＿には一時間かかります。',
          'Sentence-Audio': '[sound:s1.mp3]',
        },
        {
          Expression: '明日学校に行った。',
          'Vocabulary-Kanji': '学校',
          'Vocabulary-Audio': '[sound:v2.mp3]',
          Reading: '',
          'Sentence-Kana': '',
          'Sentence-English': '',
          'Sentence-Clozed': '',
          'Sentence-Audio': '[sound:s2.mp3]',
        },
      ],
      'Vocabulary-Kanji',
    );
    expect(scene).toEqual({
      sentence: 'そこに行くには一時間かかります。',
      translation: 'It takes an hour to get there.',
      sound: ['s1.mp3', 0],
      wordSound: ['v1.mp3', 0],
    });
  });

  test('one that keeps several scenes of a word in its note: the first of them, whole', () => {
    const kiku = {
      Expression: '貢献',
      Sentence:
        '<span data-group-id="11">これで 少しは<br>世の中に<b>貢献</b>できるかな</span><span data-group-id="10">どうせ<b>貢献</b>すれば</span>この店に<b>貢献</b>する',
      SentenceTranslation:
        '<span data-group-id="11">I wonder if…</span><span data-group-id="10">Anyway</span>To this shop',
      SentenceAudio:
        '<span data-group-id="11">[sound:a.mp3]</span><span data-group-id="10">[sound:b.mp3]</span>[sound:c.mp3]',
      Picture: '<img data-group-id="11" src="a.jpg"><img data-group-id="10" src="b.jpg"><img src="c.jpg">',
    };
    const senren = {
      word: '試す',
      sentence:
        '<span class="group"><span class="highlight">試したい</span>こと？</span><span class="group"><span class="highlight">試して</span>みるか？</span>',
      sentenceTranslation: '<span class="group">Something to try?</span><span class="group">Why don’t we?</span>',
      picture: '<img src="1.webp"><img src="2.webp">',
      sentenceAudio: '[sound:1.mp3][sound:2.mp3]',
    };

    expect(read([kiku], 'Expression')).toEqual([
      {
        sentence: 'これで 少しは 世の中に貢献できるかな',
        marked: [12, 14],
        translation: 'I wonder if…',
        sound: ['a.mp3', 0],
        picture: ['a.jpg', 0],
      },
    ]);
    expect(read([senren], 'word')).toEqual([
      {
        sentence: '試したいこと？',
        marked: [0, 4],
        translation: 'Something to try?',
        sound: ['1.mp3', 0],
        picture: ['1.webp', 0],
      },
    ]);
  });

  test('sentences with their word marked, all in one field', () => {
    const [bold, cloze] = read(
      [
        {
          Expression: '私は<b>食べる</b>。',
          Audio: '[sound:line1.mp3]',
          Snapshot: image('line1.jpg'),
          Meaning: '私 I eat',
        },
        { Expression: '水を{{c1::飲む::beber}}んだ。', Audio: '[sound:line2.mp3]', Snapshot: '', Meaning: 'I drank' },
      ],
      'Expression',
    );
    expect(bold).toEqual({
      sentence: '私は食べる。',
      marked: [2, 5],
      picture: ['line1.jpg', 0],
      sound: ['line1.mp3', 0],
    });
    expect(cloze).toEqual({ sentence: '水を飲むんだ。', marked: [2, 4], sound: ['line2.mp3', 0] });
  });

  test('one made by hand, whose names say nothing', () => {
    const notes = [
      { A: '食べる', B: '毎日パンを食べています。', C: `eat ${image('bread.png')}`, D: '口に入れて飲み込む。' },
      { A: '飲む', B: 'お茶を飲みましょう。', C: 'drink', D: '液体を体に入れる。' },
    ];
    expect(read(notes, 'A')[0]).toEqual({ sentence: '毎日パンを食べています。', picture: ['bread.png', 0] });
  });

  test('one with everything on its two sides', () => {
    const notes = [
      {
        Front: '言う<br>母は<b>何</b>も言わない。',
        Back: `いう<br>to say<br>${image('mother.jpg')}<br>[sound:1.mp3]`,
      },
      { Front: '見る<div>映画を見た。</div><div>I saw a film.</div>', Back: 'みる<br>to see' },
      { Front: '志【こころざし】', Back: `aim${image('aim.jpg')}` },
      { Front: '猫', Back: 'a cat' },
    ];
    expect(read(notes, 'Front')).toEqual([
      { sentence: '母は何も言わない。', marked: [2, 3], picture: ['mother.jpg', 0], sound: ['1.mp3', 0] },
      undefined,
      { picture: ['aim.jpg', 0] },
      undefined,
    ]);
    const back = [{ Word: '見る', Back: 'みる<br>to see<br>映画を見た。<br>I saw a film.[sound:1.mp3]' }];
    expect(read(back, 'Word')).toEqual([{ sentence: '映画を見た。', sound: ['1.mp3', 0] }]);
  });

  test('a sentence that begins with its word keeps it, and one all in kana is not how it is read', () => {
    const sentenceOf = (word: string, sentence: string) =>
      read([{ Word: word, Sentence: sentence, Picture: image('a.jpg') }], 'Word')[0]?.sentence;
    expect(sentenceOf('でも', 'でも、それは違う。')).toBe('でも、それは違う。');
    expect(sentenceOf('私', 'わたしはねこです')).toBe('わたしはねこです');
    expect(sentenceOf('私', 'わたし')).toBeUndefined();
    expect(sentenceOf('ニュース', 'NHKのニュース')).toBe('NHKのニュース');
  });

  test('what a sentence means can quote it, and be in a language written like Japanese', () => {
    const meant = (translation: string) =>
      read([{ Word: '猫', Sentence: '猫がいる。', Translation: translation, Picture: image('a.jpg') }], 'Word')[0]
        ?.translation;
    expect(meant('The word 「ねこ」 means a cat.')).toBe('The word 「ねこ」 means a cat.');
    expect(meant('猫吃了面包。')).toBe('猫吃了面包。');
    expect(meant('ねこのこと。')).toBeUndefined();
  });

  test('a definition in Japanese is no sentence of the note', () => {
    const notes = [
      { Word: '猫', Definition: '猫は小さい動物。', Sentence: '', Picture: image('cat.jpg') },
      { Word: '犬', Definition: '犬は人の友。', Sentence: 'うちの犬は大きい。', Picture: '' },
    ];
    expect(read(notes, 'Word')).toEqual([{ picture: ['cat.jpg', 0] }, undefined]);
  });
});

describe('sounds', () => {
  const [word, sentence] = ['食べる', 'もう食べる時間だ。'];
  const sounds = (audio: string, sizes: Record<string, number> | null = null, text = sentence) => {
    const { sound, wordSound } = read([{ Word: word, Sentence: text, Audio: audio }], 'Word', sizes)[0] ?? {};
    return [sound?.[0], wordSound?.[0]];
  };

  test('are told apart by what their files are called', () => {
    expect(sounds('[sound:jpod_123.mp3][sound:x_1h02m03s.mp3]')).toEqual(['x_1h02m03s.mp3', 'jpod_123.mp3']);
    expect(sounds('[sound:たべる_食べる.mp3]')).toEqual([undefined, 'たべる_食べる.mp3']);
    expect(sounds('[sound:食べる時間.mp3]')).toEqual(['食べる時間.mp3', undefined]);
    expect(sounds('[sound:sentence_9.mp3][sound:9.mp3]')).toEqual(['sentence_9.mp3', '9.mp3']);
  });

  test('or by how long they are, the first being the word’s when that says nothing', () => {
    expect(sounds('[sound:1.mp3][sound:2.mp3]', { '1.mp3': 40_000, '2.mp3': 9_000 })).toEqual(['1.mp3', '2.mp3']);
    expect(sounds('[sound:1.mp3][sound:2.mp3]')).toEqual(['2.mp3', '1.mp3']);
  });

  test('one alone is the sentence’s when there is one', () => {
    expect(sounds('[sound:1.mp3]')).toEqual(['1.mp3', undefined]);
    expect(sounds('[sound:1.mp3]', null, '')).toEqual([undefined, '1.mp3']);
  });

  test('that only say the word come without a sentence', () => {
    expect(read([{ Word: word, Sentence: sentence, 'Word Audio': '[sound:1.mp3]' }], 'Word')).toEqual([
      { wordSound: ['1.mp3', 0] },
    ]);
  });
});

describe('files', () => {
  const picture = (html: string, sizes: Record<string, number>) =>
    read([{ Word: '猫', Picture: html }], 'Word', sizes)[0]?.picture;

  test('are found however their names are written', () => {
    const sizes = { 'a & b.png': 5_000, 'mi foto.jpg': 5_000, 'ガ.png': 5_000, '100%.gif': 5_000 };
    expect(picture('<img class="x" src="a &amp; b.png">', sizes)).toEqual(['a & b.png', 5_000]);
    expect(picture("<img src='mi%20foto.jpg'>", sizes)).toEqual(['mi foto.jpg', 5_000]);
    expect(picture(image('ガ.png'.normalize('NFD')), sizes)).toEqual(['ガ.png', 5_000]);
    expect(picture('<img src=100%.gif>', sizes)).toEqual(['100%.gif', 5_000]);
  });

  test('that are not there, are elsewhere or are no use are passed over', () => {
    const sizes = { 'icon.png': 300, 'huge.png': 50_000_000, 'order.svg': 5_000, 'good.png': 5_000 };
    const useless = ['gone.png', 'https://example.com/a.png', 'data:image/png;base64,AAAA', ...Object.keys(sizes)];
    expect(picture(useless.map(image).join(''), sizes)).toEqual(['good.png', 5_000]);
    expect(picture(image('gone.png'), sizes)).toBeUndefined();
  });

  test('on too many notes are about none of them', () => {
    const scenes = Array.from({ length: 21 }, (_, at) => ({
      picture: ['logo.png', 1] as [string, number],
      ...(at === 0 ? { sound: ['a.mp3', 1] as [string, number] } : {}),
    }));
    expect(withoutCommon(scenes.slice(1))).toEqual(scenes.slice(1));
    expect(withoutCommon([...scenes, undefined])).toEqual([
      { sound: ['a.mp3', 1] },
      ...Array.from({ length: 21 }, () => undefined),
    ]);
  });

  test('none of which came with the notes', () => {
    const notes = [
      ['猫', image('cat.png')],
      ['犬', '[sound:dog.mp3]'],
    ];
    expect(isWithoutMedia(notes, () => undefined)).toBe(true);
    expect(isWithoutMedia(notes, (name) => (name === 'dog.mp3' ? 5 : undefined))).toBe(false);
    expect(isWithoutMedia([['猫', 'cat']], () => undefined)).toBe(false);
  });
});

test('texts made to take for ever take no longer than others', () => {
  const pieces = [
    ...['<img ', '<img src="', "<img src='", '<audio ', '[sound:', '<span ', '<span class="group">', '<b', '<b>'],
    ...[
      '{{c1::',
      '{{c1::a::',
      '::',
      '<rt>',
      '<script>',
      '<',
      '&#',
      '（',
      '[',
      '・',
      '漢',
      ' src=',
      '\ue000',
      '食べる ',
    ],
  ];
  const nasty = pieces.map((piece) => piece.repeat(Math.ceil(10_000 / piece.length)));
  const names = ['Word', 'Sentence', 'SentenceFurigana', 'Translation', 'Picture', 'Notes'];
  const started = performance.now();
  for (const text of nasty) {
    const values = ['食べる', ...names.slice(1).map(() => text)];
    const sceneOf = sceneReader({ fields: names, samples: [values, values] }, 0);
    sceneOf(values, '食べる', () => 0);
  }
  // Tens of milliseconds, against minutes when a pattern looks again at the same letters.
  expect(performance.now() - started).toBeLessThan(3_000);
});
