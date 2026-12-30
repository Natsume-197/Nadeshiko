import { readFileSync } from 'node:fs';
import {
  type AnkiNoteCard,
  type AnkiNoteType,
  type DrawnAnkiCard,
  drawAnkiCard,
  fillTemplate,
} from '@brigadasos/nadeshiko-shared/ankiTemplate';
import { describe, expect, it } from 'vitest';

/** A card that a real Anki drew: see `anki-addon/tests/drawn.py`. */
interface DrawnCase {
  type: AnkiNoteType;
  card: AnkiNoteCard;
  drawn: DrawnAnkiCard;
}

const cases = readFileSync(new URL('../../../anki-addon/tests/drawn.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((line): DrawnCase => JSON.parse(line));

/** Anki names a hint in its own way, puts marks that nobody sees around some names, and of a closing one with nothing open
 * says too how else it could have been opened. */
const readable = (side: string) =>
  side
    .replace(/hint[\da-f]{6,16}/g, 'hint')
    .replace(/[\u2068\u2069]/g, '')
    .replace(/ or &#x27;\{\{\^[^&]*&#x27;/g, '');
const shown = ({ front, back, ...rest }: DrawnAnkiCard) => ({ front: readable(front), back: readable(back), ...rest });

const type = (front: string, back = ''): AnkiNoteType => ({
  name: 'Basic',
  isCloze: false,
  css: '',
  fields: [{ name: 'A' }, { name: 'B' }],
  cards: [{ name: 'Card 1', front, back }],
});
const card = (...values: string[]): AnkiNoteCard => ({ values, tags: '', id: 1, ord: 0, deck: 'Mining' });

describe('a card drawn from its note', () => {
  it.each(cases.map(({ type, ...rest }) => [type.cards[0]?.front ?? '', rest.card.ord, type, rest] as const))(
    'is as Anki draws it: %j, %i',
    (_front, _ord, type, { card, drawn }) => {
      expect(shown(drawAnkiCard(type, card))).toEqual(shown(drawn));
    },
  );

  it('says that a card has no template when its deck came without it', () => {
    const drawn = drawAnkiCard(type('{{A}}'), { ...card('x', 'y'), ord: 3 });
    expect(drawn).toMatchObject({ bodyClass: 'card card4', sounds: { front: [], back: [] } });
    expect(drawn.front).toContain('blank');
  });

  it('gives a hint the same name wherever it shows, and another to each text', () => {
    const { front, back } = drawAnkiCard(type('{{hint:A}}{{hint:B}}', '{{FrontSide}}{{hint:A}}'), card('x', 'y'));
    const names = (side: string) => [...side.matchAll(/<div id="(hint[\da-f]+)"/g)].map(([, name]) => name);
    expect(new Set(names(front)).size).toBe(2);
    expect(names(back)).toEqual([...names(front), names(front)[0]]);
  });

  it('fills in a template with only some of the fields: the others are empty, and what a field says is no template', () => {
    const fill = (template: string, fields: Record<string, string>, side = {}) =>
      fillTemplate(template, new Map(Object.entries(fields)), { isBack: false, ...side });
    const source = '{{#C}}no{{#A}}{{A}}{{/A}}{{/C}}{{^C}}{{A}}{{/C}}{{C}}{{hint:C}}';
    expect(fill(source, { A: '<i>{{B}}</i>', B: 'x' })).toBe('<i>{{B}}</i>');
    expect(fill('{{FrontSide}}|{{A}}', { A: '[sound:a.mp3]' }, { isBack: true, front: 'x' })).toBe('x|[sound:a.mp3]');
    expect(fill('{{#A}}x', {})).toMatch(/^Front template has a problem/);
  });

  // Each of these took longer than anybody waits: a card can be anybody's.
  it.each([
    ['a picture that never closes', `<img ${'alt="a\'b" '.repeat(5_000)}`],
    ['pictures without a file', '<img alt=\'x\' class="y">'.repeat(5_000)],
    ['a long text without spaces', 'あ'.repeat(100_000)],
    ['kanji whose reading never ends', '漢['.repeat(5_000)],
    ['gaps that never close', '{{c1::'.repeat(5_000)],
    ['marks that never close', '<style>'.repeat(3_000)],
  ])('does not take forever with %s', (_, value) => {
    const each = type('{{A}}{{furigana:A}}{{text:A}}{{cloze:A}}{{hint:A}}', '{{FrontSide}}{{B}}');
    expect(drawAnkiCard(each, card(value, value)).front).not.toBe('');
  });
});
