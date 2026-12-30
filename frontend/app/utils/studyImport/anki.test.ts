import { describe, expect, test } from 'vitest';
import { describeKind, type NoteKind, spread } from './anki';

describe('which field has the word', () => {
  const kind = (fields: string[], ...samples: string[][]): NoteKind => ({
    id: '1',
    name: 'Mine',
    fields,
    type: { name: 'Mine', isCloze: false, css: '', fields: fields.map((field) => ({ name: field })), cards: [] },
    samples,
  });

  test('goes by its name, and shows what is in each', () => {
    const choice = describeKind(
      kind(
        ['Sentence', 'Word Reading', 'Word', 'Meaning'],
        ['猫がいる。', 'ねこ', '猫', 'cat'],
        ['犬', 'いぬ', '犬小屋', 'dog'],
      ),
    );
    // Its name says it although half of the words have one letter.
    expect(choice.guess).toBe('Word');
    expect(choice.fields).toEqual([
      { name: 'Sentence', examples: ['犬'] },
      { name: 'Word Reading', examples: ['ねこ', 'いぬ'] },
      { name: 'Word', examples: ['猫', '犬小屋'] },
    ]);
    expect(choice.meaning).toBe('Meaning');
    expect(choice.texts).toEqual([
      { name: 'Sentence', examples: ['猫がいる。', '犬'] },
      { name: 'Meaning', examples: ['cat', 'dog'] },
    ]);
  });

  test('goes by what is in them when their names say nothing', () => {
    const choice = describeKind(
      kind(['Kana', 'A', 'B'], ['たべる', '食べる', 'comer'], ['のむ', '飲む', 'beber'], ['みる', '見る', 'ver']),
    );
    expect(choice.guess).toBe('A');
  });

  test('is the marked word of a sentence when there is nothing better', () => {
    const choice = describeKind(
      kind(['Front', 'Back'], ['私は<b>食べる</b>。', 'I eat'], ['私は<b>飲む</b>。', 'I drink']),
    );
    expect(choice.guess).toBe('Front');
    expect(choice.fields[0]?.examples).toEqual(['食べる', '飲む']);
  });

  test('is none in a deck of kanji, nor in one of another language', () => {
    expect(describeKind(kind(['kanji', 'keyword'], ['猫', 'cat'], ['犬', 'dog'], ['鳥', 'bird'])).guess).toBeNull();
    expect(describeKind(kind(['Front', 'Back'], ['dog', 'perro']))).toEqual({
      id: '1',
      name: 'Mine',
      fields: [],
      guess: null,
      texts: [
        { name: 'Front', examples: ['dog'] },
        { name: 'Back', examples: ['perro'] },
      ],
      meaning: null,
    });
  });
});

test('some notes are taken from all over the deck', () => {
  expect(spread([1, 2, 3], 5)).toEqual([1, 2, 3]);
  expect(spread([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 5)).toEqual([0, 2, 4, 6, 8]);
});
