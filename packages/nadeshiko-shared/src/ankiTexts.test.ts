import { describe, expect, test } from 'vitest';
import { LONGEST_MEANING, meaningField, meaningIn, textsReader } from './ankiTexts';

/** The name of the field with what the words mean, in notes of one kind. The first field has the word. */
function meaningOf(...notes: ReadonlyArray<Record<string, string>>): string | undefined {
  const fields = Object.keys(notes[0] ?? {});
  return fields[meaningField({ fields, samples: notes.map((note) => fields.map((field) => note[field] ?? '')) }, 0)];
}

describe('which field says what the word means', () => {
  test('is the one called so, and not the one of the sentence', () => {
    const note = {
      Word: '食べる',
      'Word Reading': 'たべる',
      Sentence: 'もう<b>食べた</b>の？',
      'Sentence Meaning': 'have you eaten yet',
      'Word Meaning': 'to eat',
      'Pitch Accent': '<svg></svg>ニほん',
      Frequency: '120',
    };
    expect(meaningOf(note)).toBe('Word Meaning');
  });

  test('is the one of the word in an older deck, where its language is what says it', () => {
    const note = {
      'Vocabulary-Kanji': '行く',
      'Vocabulary-Pos': 'Verb',
      'Vocabulary-English': 'go',
      Expression: 'そこに行くには一時間かかります。',
      'Sentence-English': 'It takes an hour to get there.',
      Caution: '',
    };
    expect(meaningOf(note)).toBe('Vocabulary-English');
  });

  test('has names in other languages', () => {
    for (const name of ['Significado', 'Definición', 'Tradução', 'Español', '意味', '释义', 'Arti', 'VocabDef']) {
      expect(meaningOf({ Palabra: '猫', [name]: 'algo', Nivel: 'N5' })).toBe(name);
    }
  });

  test('is the definition that a reader keeps first, as long as it is short', () => {
    const long = `<ol><li>${'to eat, and many more things '.repeat(10)}</li></ol>`;
    const mined = (main: string, glossary: string) => ({
      Expression: '食べる',
      MainDefinition: main,
      Glossary: glossary,
      Hint: 'a hint',
      MiscInfo: 'A show, episode 1',
    });
    expect(meaningOf(mined('to eat', long))).toBe('MainDefinition');
    expect(meaningOf(mined(long, 'to eat'))).toBe('Glossary');
    // All that dictionaries say is in ours too.
    expect(meaningOf(mined(long, long))).toBeUndefined();
  });

  test('is the other side of a card that only has two', () => {
    const cards = [
      { Front: '食べる', Back: 'comer' },
      { Front: '飲む', Back: 'のむ<br>beber' },
      { Front: '猫', Back: '吃' },
    ];
    expect(meaningOf(...cards)).toBe('Back');
  });

  test('is none when that side says how it is read, or the same on every card', () => {
    expect(meaningOf({ Front: '食べる', Back: 'たべる' }, { Front: '猫', Back: 'ねこ' })).toBeUndefined();
    expect(
      meaningOf(
        { Front: '食べる', Unit: 'Lesson 1' },
        { Front: '猫', Unit: 'Lesson 1' },
        { Front: '犬', Unit: 'Lesson 1' },
      ),
    ).toBeUndefined();
    expect(meaningOf({ Front: '食べる', Where: 'https://example.com/1' })).toBeUndefined();
  });

  test('on a card that asks with a sentence, has to say that it is of the word', () => {
    const asks = '私は<b>食べる</b>。';
    expect(meaningOf({ Expression: asks, Meaning: 'I eat' })).toBeUndefined();
    expect(meaningOf({ Front: asks, Back: 'I eat' })).toBeUndefined();
    expect(meaningOf({ Expression: asks, Meaning: 'I eat', 'Word Meaning': 'to eat' })).toBe('Word Meaning');
    expect(meaningOf({ Expression: asks, Meaning: 'I eat', Definition: 'to eat' })).toBe('Definition');
  });

  test('is not the one with whole sentences, whatever it is called', () => {
    const note = { Word: '食べる', English: 'I have already eaten my breakfast.' };
    expect(meaningOf(note)).toBeUndefined();
    expect(meaningOf({ ...note, 'Word Meaning': 'to eat' })).toBe('Word Meaning');
  });

  test('is not the translation of the sentence, when there is one', () => {
    const mined = { Word: '食べる', Sentence: 'もう<b>食べた</b>の？', Translation: 'have you eaten yet' };
    expect(meaningOf(mined)).toBeUndefined();
    expect(meaningOf({ ...mined, Definitions: 'to eat' })).toBe('Definitions');
    expect(meaningOf({ ...mined, Translation: 'to eat', 'Sentence Translation': 'Have you eaten yet?' })).toBe(
      'Translation',
    );
    expect(meaningOf({ Word: '食べる', Translation: 'to eat', Picture: '<img src="a.webp">' })).toBe('Translation');
  });

  test('is not the one of a kanji, unless that is what the word is called', () => {
    expect(meaningOf({ Word: '食堂', 'Kanji Meaning': 'eat, hall' })).toBeUndefined();
    expect(meaningOf({ Kanji: '食堂', 'Kanji Meaning': 'dining hall' })).toBe('Kanji Meaning');
  });
});

describe('what a word means', () => {
  test('is read without how it is written there', () => {
    expect(meaningIn('to&nbsp;eat, <b>to live</b> on', '食べる')).toBe('to eat, to live on');
    expect(meaningIn('<ol><li>to eat;</li><li>to live on</li></ol>[sound:a.mp3]', '食べる')).toBe('to eat; to live on');
    expect(meaningIn('食べる<br>【たべる】<br>to eat', '食べる')).toBe('to eat');
    // Anki does not show the lines that only the HTML has.
    expect(meaningIn('to eat, when\n  it is a meal<br>\r\nto live on', '食べる')).toBe(
      'to eat, when it is a meal; to live on',
    );
  });

  test('comes without the labels of a dictionary', () => {
    const yomitan =
      '<div class="yomitan-glossary"><ol><li data-dictionary="JMdict"><i>(★, v1, vt, JMdict)</i> <ul><li>to eat</li></ul></li></ol></div>';
    expect(meaningIn(yomitan, '食べる')).toBe('to eat');
  });

  test('is nothing when it is empty, a picture or too long', () => {
    for (const html of ['', '<img src="a.webp">', '1', 'x'.repeat(LONGEST_MEANING + 1)]) {
      expect(meaningIn(html, '食べる')).toBeUndefined();
    }
  });
});

describe('the texts of a note', () => {
  const fields = ['Word', 'Word Meaning', 'Notes', 'Pitch Accent Notes', 'Mnemonic'];
  const values = ['私', 'I, me', 'Can also be read <b>わたくし</b>.<br>It is formal.', 'Flat', 'A private person'];

  test('are what its word means and what was noted about it', () => {
    expect(textsReader(fields, 1)(values, '私')).toEqual({
      meaning: 'I, me',
      note: 'Can also be read わたくし.\nIt is formal.\nA private person',
    });
    expect(textsReader(fields, 1)(['私', '', '', '', ''], '私')).toEqual({});
  });

  test('are not cut where only their HTML begins another line', () => {
    const note = textsReader(['Word', 'Notes'], -1)(
      ['次', 'It can sound closer \nto n.<br>\n<i>Not</i>\nalways.'],
      '次',
    );
    expect(note).toEqual({ note: 'It can sound closer to n.\nNot always.' });
  });

  test('have the addresses of their links, which are what "see this video" is about', () => {
    const noteOf = (html: string) => textsReader(['Word', 'Notes'], -1)(['次', html], '次').note;
    expect(noteOf('Please see <a class="x" href="https://a.test/watch?v=1&amp;t=2">this <b>video</b></a> first.')).toBe(
      'Please see this video (https://a.test/watch?v=1&t=2) first.',
    );
    expect(noteOf('<A HREF=\'http://a.test/1\'>One</A><br><a href="https://a.test/2">two</a>')).toBe(
      'One (http://a.test/1)\ntwo (https://a.test/2)',
    );
    // Not when it is written there already, nor what is no page or has nothing to press.
    expect(noteOf('<a href="https://a.test/">https://a.test</a>')).toBe('https://a.test');
    expect(noteOf('<a href="javascript:alert(1)">this</a> and <a href="a.html">that</a>')).toBe('this and that');
    expect(noteOf('Alone<a href="https://a.test/"><br></a>, <a name="x">here</a>')).toBe('Alone\n, here');
  });

  test('come without the meaning when it is ours, or nobody wants it', () => {
    const { note } = textsReader(fields, 1)(values, '私');
    expect(textsReader(fields, -1)(values, '私')).toEqual({ note });
    expect(textsReader(fields, 1)(values, '私', 'nadeshiko:1311110:わたし')).toEqual({ note });
  });
});

test.each(['<i>(', '<i>(a)</i', 'A a ', '; ', '<br>', '\n', '<a href="https:', '<a href="https://a.test">a</a '])(
  'a text with %j over and over takes no longer than others',
  (piece) => {
    const text = piece.repeat(200_000 / piece.length);
    const [fields, values] = [
      ['Word', 'Meaning', 'Notes'],
      ['猫', text, text],
    ];
    const start = performance.now();
    meaningField({ fields, samples: [values] }, 0);
    textsReader(fields, 1)(values, '猫');
    expect(performance.now() - start).toBeLessThan(2_000);
  },
);
