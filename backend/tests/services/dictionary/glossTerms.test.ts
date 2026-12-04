import { describe, it, expect } from 'vitest';
import { contentWords, type GlossWord, glossTermRows, normalizeTerm } from '@app/services/dictionary/glossTerms';
import { derivedNounsOf, lookupTerms, reverseTerm, singularOf } from '@app/services/dictionary/reverse';

const word = (id: number, common: boolean, rank: number | null, ...senses: string[][]): GlossWord => ({
  id,
  common,
  frequencyRank: rank,
  senses: senses.map((glosses) => ({ misc: [], glosses: glosses.map((text) => ({ text })) })),
});

/** The words' order under a term, best first, as the lookup reads it. */
function ranked(term: string, words: GlossWord[]): number[] {
  return words
    .flatMap(glossTermRows)
    .filter((row) => row.term === term)
    .sort((a, b) => b.score - a.score || a.word_id - b.word_id)
    .map((row) => row.word_id);
}

describe('normalizeTerm', () => {
  it('drops the infinitive to, notes in parentheses, case and accents', () => {
    expect(normalizeTerm('to eat (fodder, grass, etc.)')).toBe('eat');
    expect(normalizeTerm('To Put into the Mouth')).toBe('put into the mouth');
    expect(normalizeTerm('café')).toBe('cafe');
    expect(normalizeTerm('to live on (e.g. a salary)')).toBe('live on');
    expect(normalizeTerm('(n) ')).toBe('');
    expect(normalizeTerm('dog (Canis (lupus) familiaris)')).toBe('dog');
  });
});

describe('contentWords', () => {
  it('keeps the words a reader could mean and leaves out the glue', () => {
    expect(contentWords('put into the mouth')).toEqual(['put', 'mouth']);
    expect(contentWords("one's own")).toEqual(['own']);
  });
});

describe('glossTermRows', () => {
  // Trimmed from JMdict (EDRDG, CC BY-SA 4.0); ranks as in our corpus.
  const taberu = word(1, true, 190, ['to eat'], ['to live on (e.g. a salary)', 'to live off', 'to subsist on']);
  const kuu = word(2, true, 531, ['to eat'], ['to live', 'to make a living', 'to survive']);
  const kissuru = word(3, true, 22_607, ['to eat', 'to drink', 'to smoke', 'to take']);
  const kuchiNiSuru = word(4, false, 1_804, ['to taste', 'to eat', 'to drink'], ['to speak (of)']);
  const meshiWoKuu = word(5, false, 13_211, ['to have a meal', 'to eat']);
  const hamu = word(6, false, 25_183, ['to eat (fodder, grass, etc.)']);
  const shokusuru = word(7, false, 15_223, ['to eat']);
  const tabemono = word(8, true, 600, ['food', 'something to eat']);
  const all = [tabemono, shokusuru, hamu, meshiWoKuu, kuchiNiSuru, kissuru, kuu, taberu];

  it('puts the common words that mean exactly that first', () => {
    expect(ranked('eat', all).slice(0, 3)).toEqual([1, 2, 3]);
  });

  it('puts a word that only contains the meaning after every word that has it as a meaning', () => {
    const order = ranked('eat', all);
    expect(order.at(-1)).toBe(8);
    expect(order).toHaveLength(8);
  });

  it('finds a word under each content word of a longer meaning, and a phrase as a whole', () => {
    expect(ranked('meal', all)).toEqual([5]);
    expect(ranked('have a meal', all)).toEqual([5]);
  });

  it('writes each term once per word, with its best score', () => {
    const rows = glossTermRows(word(9, false, null, ['to eat'], ['to eat greedily']));
    expect(rows.filter((row) => row.term === 'eat')).toHaveLength(1);
  });

  it('puts a plain meaning over one narrowed by a note or an acronym', () => {
    const neko = word(11, false, null, ['cat (esp. the domestic cat)']);
    const cat = word(12, false, null, ['CAT']);
    const plain = word(13, false, null, ['cat']);
    expect(ranked('cat', [cat, neko, plain])[0]).toBe(13);
  });

  it('lets a much more frequent word win though its meaning carries a note', () => {
    const tsumetai = word(14, true, 1_076, ['cold (to the touch)']);
    const hiyayaka = word(15, true, 7_192, ['cold']);
    expect(ranked('cold', [hiyayaka, tsumetai])).toEqual([14, 15]);
  });

  it('puts the JLPT word a learner meets first over a rarer synonym', () => {
    const hashiru: GlossWord = { ...word(16, true, 982, ['to run']), jlpt: 5 };
    const kakeru: GlossWord = { ...word(17, true, 497, ['to run', 'to dash']), jlpt: 1 };
    expect(ranked('run', [kakeru, hashiru])).toEqual([16, 17]);
  });

  it('finds a state verb under its state and a noun phrase under its head noun', () => {
    const okoru = word(18, true, 383, ['to get angry', 'to get mad']);
    const funzen = word(19, false, 20_000, ['indignantly', 'angry']);
    expect(ranked('angry', [funzen, okoru])).toEqual([18, 19]);

    const eki = word(20, true, 4_550, ['railway station', 'train station']);
    const piece = word(21, true, 900, ['station of the cross']);
    expect(ranked('station', [piece, eki])[0]).toBe(20);
  });

  it('drops a leading article', () => {
    expect(normalizeTerm('the world')).toBe('world');
    expect(normalizeTerm('a little')).toBe('little');
  });

  it('sends acronyms, titles and field terms down', () => {
    const acronym = word(22, false, null, ['CAT', 'Credit Authorization Terminal']);
    const title: GlossWord = {
      id: 23,
      common: false,
      frequencyRank: null,
      senses: [{ misc: [], pos: ['work'], glosses: [{ text: 'Chopsticks' }] }],
    };
    const goTerm: GlossWord = {
      id: 24,
      common: false,
      frequencyRank: null,
      senses: [{ misc: [], field: ['go'], glosses: [{ text: 'dog' }] }],
    };
    const plainCat = word(25, false, null, ['cat (esp. the domestic cat)']);
    const plainDog = word(26, false, null, ['dog']);
    const hashi = word(27, false, null, ['chopsticks']);
    expect(ranked('cat', [acronym, plainCat])).toEqual([25, 22]);
    expect(ranked('chopsticks', [title, hashi])).toEqual([27, 23]);
    expect(ranked('dog', [goTerm, plainDog])).toEqual([26, 24]);
  });

  it('sends slang and dialect down', () => {
    const slang: GlossWord = {
      id: 28,
      common: false,
      frequencyRank: null,
      senses: [{ misc: ['sl'], glosses: [{ text: 'delicious' }] }],
    };
    const dialect: GlossWord = {
      id: 29,
      common: false,
      frequencyRank: null,
      senses: [{ misc: [], dialect: ['rkb'], glosses: [{ text: 'delicious' }] }],
    };
    const plain = word(30, false, null, ['delicious']);
    expect(ranked('delicious', [slang, dialect, plain])[0]).toBe(30);
  });

  it('takes a head noun only from a sense first meaning: a scaredy cat is no cat', () => {
    const yowamushi = word(31, true, 9_000, ['coward', 'weakling', 'scaredy cat']);
    expect(ranked('cat', [yowamushi])).toEqual([31]);
    expect(glossTermRows(yowamushi).find((row) => row.term === 'cat')?.score).toBeLessThan(80);
  });

  it('finds "rich person" under rich', () => {
    const kanemochi = word(32, true, 3_296, ['rich person', 'wealthy person']);
    expect(ranked('rich', [kanemochi])).toEqual([32]);
  });

  it('sends archaic senses down', () => {
    const old: GlossWord = { ...shokusuru, id: 10, senses: [{ misc: ['arch'], glosses: [{ text: 'to eat' }] }] };
    expect(ranked('eat', [old, shokusuru])).toEqual([7, 10]);
  });
});

describe('reverseTerm', () => {
  it('accepts English words and short phrases only', () => {
    expect(reverseTerm('to eat')).toBe('eat');
    expect(reverseTerm('  Cat ')).toBe('cat');
    expect(reverseTerm('食べる')).toBeNull();
    expect(reverseTerm('this is a whole sentence here')).toBeNull();
    expect(reverseTerm('')).toBeNull();
  });
});

describe('singularOf', () => {
  it('guesses the singular of a plural query', () => {
    expect(singularOf('cats')).toBe('cat');
    expect(singularOf('berries')).toBe('berry');
    expect(singularOf('boxes')).toBe('box');
    expect(singularOf('glass')).toBeNull();
    expect(singularOf('is')).toBeNull();
  });
});

describe('derivedNounsOf', () => {
  it('guesses the noun JMdict may gloss instead of the adjective or verb', () => {
    expect(derivedNounsOf('sick')).toContain('sickness');
    expect(derivedNounsOf('safe')).toContain('safety');
    expect(derivedNounsOf('marry')).toContain('marriage');
    expect(derivedNounsOf('true')).toContain('truth');
    expect(derivedNounsOf('hungry')).toContain('hunger');
    expect(derivedNounsOf('happy')).toContain('happiness');
    expect(derivedNounsOf('have a meal')).toEqual([]);
  });
});

describe('lookupTerms', () => {
  it('looks a query up under itself first, then its singular, then its nouns', () => {
    const terms = lookupTerms('cats');
    expect(terms[0]).toEqual({ term: 'cats', penalty: 0 });
    expect(terms[1]).toEqual({ term: 'cat', penalty: 10 });
    expect(terms.slice(2).every((entry) => entry.penalty === 20)).toBe(true);
  });
});
