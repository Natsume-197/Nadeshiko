import type { AnkiCardSounds, AnkiDeckCard } from './ankiDeck';

/**
 * Draws a card as Anki does: the templates of its kind of note, with what its note says in the place of each field. A deck
 * that is in step with Anki comes drawn, by Anki itself; one that comes in a file has only the note, and this. So do our
 * own cards when they go in a template of the community.
 *
 * Whatever Anki does with a template is done here too, odd as it may be: `ankiTemplate.test.ts` has what the real one drew
 * for each case.
 */

/** A kind of note: what all the cards made from it share. */
export interface AnkiNoteType {
  name: string;
  /** One card for each number of its gaps, all with the first template, and not one for each template. */
  isCloze: boolean;
  css: string;
  fields: AnkiField[];
  /** By the place of the card in its note. Null for one that nobody brought. */
  cards: Array<AnkiTemplate | null>;
}

/** The letter is the one an answer is typed in. */
export interface AnkiField {
  name: string;
  font?: string;
  size?: number;
}

export interface AnkiTemplate {
  name: string;
  front: string;
  back: string;
}

/** A card with its note, as far as its templates can ask. */
export interface AnkiNoteCard {
  /** In the order of the fields of its kind. */
  values: readonly string[];
  /** With a space between one and another. */
  tags: string;
  /** Its number in Anki, and its place among the cards of its note, from 0. */
  id: number;
  ord: number;
  /** With `::` between a deck and the ones inside it. */
  deck: string;
  /** The colour of its flag, or 0. */
  flag?: number;
}

export type DrawnAnkiCard = Pick<AnkiDeckCard, 'front' | 'back' | 'bodyClass' | 'sounds'>;

// Reading a template

type Node =
  | { is: 'text'; text: string }
  | { is: 'field'; name: string; filters: string[] }
  | { is: 'if' | 'unless'; name: string; inside: Node[] };

/** What Anki says of a template that it cannot follow. */
class TemplateError extends Error {}

/** A comment stays as it is, with whatever it has inside. */
const MARKS = /<!--.*?-->|\{\{(.*?)\}\}/gs;
/** A template from before 2.0 may say that its marks are others, and then the ones of now are nothing in it. */
const OLD_START = '{{=<% %>=}}';
const OLD_MARKS = /<!--.*?-->|<%(.*?)%>/gs;

const quoted = (name: string) => `'${name}'`;

function readTemplate(template: string): Node[] {
  const trimmed = template.trimStart();
  const isOld = trimmed.startsWith(OLD_START);
  const text = isOld ? trimmed.slice(OLD_START.length) : template;
  const all: Node[] = [];
  /** The conditions that are open, the last one first. */
  const open: Array<{ name: string; inside: Node[] }> = [];
  const add = (node: Node) => (open[0]?.inside ?? all).push(node);
  let from = 0;
  for (const mark of text.matchAll(isOld ? OLD_MARKS : MARKS)) {
    if (mark.index > from) add({ is: 'text', text: text.slice(from, mark.index) });
    from = mark.index + mark[0].length;
    if (mark[1] === undefined) {
      add({ is: 'text', text: mark[0] });
      continue;
    }
    const said = mark[1].replace(/^\{+/, '').trim();
    const [sign, name] = [said.length > 1 ? said[0] : '', said.slice(1).trimStart()];
    if (sign === '#' || sign === '^') {
      const node: Extract<Node, { inside: Node[] }> = { is: sign === '#' ? 'if' : 'unless', name, inside: [] };
      add(node);
      open.unshift(node);
    } else if (sign === '/') {
      const last = open.shift();
      if (!last) throw new TemplateError(`Found ${quoted(`{{/${name}}}`)}, but missing ${quoted(`{{#${name}}}`)}`);
      if (last.name !== name) {
        throw new TemplateError(`Found ${quoted(`{{/${name}}}`)}, but expected ${quoted(`{{/${last.name}}}`)}`);
      }
    } else {
      const parts = said.split(':');
      add({ is: 'field', name: parts.pop() ?? '', filters: parts.reverse() });
    }
  }
  if (from < text.length) add({ is: 'text', text: text.slice(from) });
  if (open[0]) throw new TemplateError(`Missing ${quoted(`{{/${open[0].name}}}`)}`);
  return all;
}

// What a filter does to a field

const TAGS = /<!--.*?-->|<style[^>]*>.*?<\/style>|<script[^>]*>.*?<\/script>|<[^>]*>/gis;
const ENTITY = /&(?:#(\d+)|#x([\da-f]+)|([a-z][a-z\d]*));/gi;
/** The letters from 160 on, and the signs that a text is written with. */
const LATIN =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';
const GREEK =
  'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho  Sigma Tau Upsilon Phi Chi Psi Omega';
const SIGNS: Readonly<Record<string, number>> = {
  ...{ quot: 34, amp: 38, apos: 39, lt: 60, gt: 62, OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376 },
  ...{ circ: 710, tilde: 732, ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207 },
  ...{ ndash: 8211, mdash: 8212, lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222 },
  ...{ dagger: 8224, Dagger: 8225, bull: 8226, hellip: 8230, permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249 },
  ...{ rsaquo: 8250, oline: 8254, frasl: 8260, euro: 8364, trade: 8482, larr: 8592, uarr: 8593, rarr: 8594 },
  ...{ darr: 8595, harr: 8596, crarr: 8629, lArr: 8656, uArr: 8657, rArr: 8658, dArr: 8659, hArr: 8660 },
  ...{ forall: 8704, part: 8706, exist: 8707, empty: 8709, nabla: 8711, isin: 8712, notin: 8713, ni: 8715, prod: 8719 },
  ...{ sum: 8721, minus: 8722, lowast: 8727, radic: 8730, prop: 8733, infin: 8734, ang: 8736, and: 8743, or: 8744 },
  ...{ cap: 8745, cup: 8746, int: 8747, there4: 8756, sim: 8764, cong: 8773, asymp: 8776, ne: 8800, equiv: 8801 },
  ...{ le: 8804, ge: 8805, sub: 8834, sup: 8835, nsub: 8836, sube: 8838, supe: 8839, oplus: 8853, otimes: 8855 },
  ...{ perp: 8869, sdot: 8901, loz: 9674, spades: 9824, clubs: 9827, hearts: 9829, diams: 9830, sigmaf: 962 },
  ...Object.fromEntries(LATIN.split(' ').map((name, at) => [name, 160 + at])),
  ...Object.fromEntries(
    GREEK.split(' ').flatMap(
      (name, at): Array<[string, number]> =>
        name
          ? [
              [name, 913 + at],
              [name.toLowerCase(), 945 + at],
            ]
          : [],
    ),
  ),
};
const LAST_LETTER = 0x10ffff;

/** The letters that the entities of a text are of. With one that is no entity, Anki leaves all of them as they are. */
function decoded(html: string): string {
  if (!html.includes('&')) return html;
  let isRight = !html.replace(ENTITY, '').includes('&');
  const text = html.replace(ENTITY, (_, decimal?: string, hex?: string, name = '') => {
    const point = decimal ? Number(decimal) : hex ? Number.parseInt(hex, 16) : SIGNS[name];
    if (point === undefined || point > LAST_LETTER) isRight = false;
    return isRight && point !== undefined ? String.fromCodePoint(point) : '';
  });
  return isRight ? text.replaceAll('\u00a0', ' ') : html;
}
const plainText = (html: string): string => decoded(html.replace(TAGS, ''));

const LETTER: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
};
const escaped = (text: string): string => text.replace(/[&<>"']/g, (letter) => LETTER[letter] ?? letter);
/** For the value of an attribute, where Anki writes everything that is not a letter or a number as its code. */
const attribute = (text: string): string =>
  text.replace(
    /[^a-z\d\u0100-\u{10ffff}]/giu,
    (letter) => LETTER[letter] ?? `&#x${(letter.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(2, '0')};`,
  );

/** `漢字[かんじ]`, with the space that says where the kanji begin. If nothing begins with the first letter of a text without
 * spaces, nothing does with the ones after it: looking there too would take minutes. */
const RUBY = / ?(?<![^ >\]])([^ >]+?)\[([^\n]+?)\]/g;
const withRuby = (text: string, write: (kanji: string, kana: string) => string): string =>
  text
    .replaceAll('&nbsp;', ' ')
    .replace(RUBY, (whole, kanji: string, kana: string) => (kana.startsWith('sound:') ? whole : write(kanji, kana)));

/** Always the same for a text, so that the one of the front is found when the back shows it again. */
function markOf(text: string): string {
  let mark = 0x811c9dc5;
  for (let at = 0; at < text.length; at++) mark = Math.imul(mark ^ text.charCodeAt(at), 0x01000193) >>> 0;
  return mark.toString(16);
}
function hint(text: string, field: string): string {
  if (!text.trim()) return text;
  const id = `hint${markOf(`${field}:${text}`)}`;
  return `
<a class=hint href="#"
onclick="this.style.display='none';
document.getElementById('${id}').style.display='block';
return false;" draggable=false>
${field}</a>
<div id="${id}" class=hint style="display: none">${text}</div>
`;
}

// Gaps

interface Gap {
  /** The numbers of the cards that ask for it. */
  of: number[];
  inside: Array<string | Gap>;
  hint?: string;
}

const GAP_MARKS = /\{\{c(\d+(?:,\d+)*)::|\}\}/g;
/** Past this many, one inside another, the rest are only text. */
const DEEPEST = 10;

function gapsOf(text: string): Array<string | Gap> {
  const all: Array<string | Gap> = [];
  const open: Gap[] = [];
  const add = (part: string | Gap) => (open.at(-1)?.inside ?? all).push(part);
  const addText = (part: string) => {
    const last = open.at(-1);
    const at = last ? part.indexOf('::') : -1;
    if (last && at >= 0) last.hint = part.slice(at + 2);
    if (part) add(at >= 0 ? part.slice(0, at) : part);
  };
  let from = 0;
  for (const mark of text.matchAll(GAP_MARKS)) {
    addText(text.slice(from, mark.index));
    from = mark.index + mark[0].length;
    if (mark[1] !== undefined) {
      if (open.length < DEEPEST) open.push({ of: mark[1].split(',').map(Number), inside: [] });
      continue;
    }
    const closed = open.pop();
    add(closed ?? mark[0]);
  }
  addText(text.slice(from));
  return all;
}

/** What a shape over a picture is, from how a note writes it. */
const SHAPE = 'image-occlusion:';
const SHAPE_NAMES: Readonly<Record<string, string>> = { oi: 'occludeInactive', fs: 'font-size' };
function shape(text: string, isAsked: boolean, isBack: boolean, of: number[]): string {
  // A colon that is part of a value has a bar before it.
  const [kind = '', ...said] = text.split(/(?<!\\):/);
  const values = said.flatMap((one) => {
    const at = one.indexOf('=');
    if (at <= 0) return [];
    const [name, value] = [one.slice(0, at), one.slice(at + 1)];
    return `data-${SHAPE_NAMES[name] ?? name}="${name === 'text' ? attribute(value.replaceAll('\\:', ':')) : value}" `;
  });
  const isAlways = of.includes(0);
  const look = isAlways || (isAsked && !isBack) ? 'cloze' : isAsked ? 'cloze-highlight' : 'cloze-inactive';
  return `<div class="${look}" data-ordinal="${of.join(',')}" data-shape="${kind}" ${values.join('')}></div>`;
}

const MATH = /(\\[([])(.*?)(\\[\])])/gs;

/** A text with the gaps of a card asked for, or filled in on its back. Nothing when it has none of that card. */
function withGaps(text: string, card: number, isBack: boolean): string {
  let isAsked = false;
  const show = (part: string | Gap): string => {
    if (typeof part === 'string') return part;
    const { of, inside, hint: said = '...' } = part;
    const isThis = of.includes(card);
    isAsked ||= isThis;
    const [first] = inside;
    if (typeof first === 'string' && first.startsWith(SHAPE)) {
      return shape(first.slice(SHAPE.length), isThis, isBack, of);
    }
    const whole = inside.map(show).join('');
    const number = `data-ordinal="${of.join(',')}"`;
    if (isThis && !isBack) return `<span class="cloze" data-cloze="${attribute(whole)}" ${number}>[${said}]</span>`;
    return `<span class="${isThis ? 'cloze' : 'cloze-inactive'}" ${number}>${whole}</span>`;
  };
  const shown = gapsOf(text).map(show).join('');
  // What draws a formula takes no HTML in it.
  return isAsked ? shown.replace(MATH, (_, start, inside, end) => start + inside.replace(TAGS, '') + end) : '';
}

/** Only what the gaps of a card have, one after another. */
function onlyGaps(text: string, card: number, isBack: boolean): string[] {
  const inGap = (part: string | Gap): string => (typeof part === 'string' ? part : part.inside.map(inGap).join(''));
  const find = (part: string | Gap): string[] => {
    if (typeof part === 'string') return [];
    const { of, inside, hint: said = '...' } = part;
    return [...(of.includes(card) ? [isBack ? inGap(part) : said] : []), ...inside.flatMap(find)];
  };
  return gapsOf(text).flatMap(find);
}

/** The numbers of the cards that the gaps of a note make. */
function gapNumbers(values: readonly string[]): number[] {
  const find = (part: string | Gap): number[] =>
    typeof part === 'string' ? [] : [...part.of, ...part.inside.flatMap(find)];
  return [...new Set(values.flatMap((value) => gapsOf(value).flatMap(find)))].sort((a, b) => a - b);
}

// Drawing

/** Anki takes a field with only this in it as one that is empty. */
const EMPTY = /^(?:[ \t\n\v\f\r]|<\/?(?:br|div) ?\/?>)*$/i;

interface Side {
  fields: ReadonlyMap<string, string>;
  card: number;
  isBack: boolean;
  /** What `{{FrontSide}}` is. */
  front: string;
  /** Not all the fields of the note are here: any other is empty, and not a mistake of the template. */
  isPartial?: boolean;
}

const FILTERS: Readonly<Record<string, (text: string, field: string, side: Side) => string>> = {
  '': (text) => text,
  text: plainText,
  furigana: (text) => withRuby(text, (kanji, kana) => `<ruby><rb>${kanji}</rb><rt>${kana}</rt></ruby>`),
  kanji: (text) => withRuby(text, (kanji) => kanji),
  kana: (text) => withRuby(text, (_, kana) => kana),
  type: (_, field) => `[[type:${field}]]`,
  hint,
  cloze: (text, _, { card, isBack }) => withGaps(text, card, isBack),
  'cloze-only': (text, _, { card, isBack }) => onlyGaps(text, card, isBack).join(', '),
};

function filtered(value: string, field: string, filters: readonly string[], side: Side): string {
  // The only two that change what another one does.
  const typed = filters.length === 2 && filters[1] === 'type' ? filters[0] : undefined;
  if (typed === 'cloze' || typed === 'nc') return `[[type:${typed}:${field}]]`;
  let text = value;
  for (const name of filters) {
    if (name.startsWith('tts ')) text = `[anki:tts ${name.slice(4)}]${text}[/anki:tts]`;
    // From one that belongs to an add-on on, Anki leaves the text as it is.
    else if (!Object.hasOwn(FILTERS, name)) return text;
    else text = FILTERS[name]?.(text, field, side) ?? text;
  }
  return text;
}

const isGapCondition = (name: string) => /^c\d+$/.test(name);

function drawNodes(nodes: readonly Node[], side: Side): string {
  return nodes
    .map((node): string => {
      if (node.is === 'text') return node.text;
      const { name } = node;
      const value = side.fields.get(name) ?? (side.isPartial ? '' : undefined);
      if (node.is === 'field') {
        if (name === 'FrontSide') return side.front;
        if (value !== undefined) return filtered(value, name, node.filters, side);
        if (name === '' && node.filters.length > 0) return filtered('', '', node.filters, side);
        const said = `{{${[...node.filters.toReversed(), name].join(':')}}}`;
        throw new TemplateError(`Found ${quoted(said)}, but there is no field called ${quoted(name)}`);
      }
      if (value === undefined && !isGapCondition(name)) {
        const said = `{{${node.is === 'if' ? '#' : '^'}${name}}}`;
        throw new TemplateError(`Found ${quoted(said)}, but there is no field called ${quoted(name)}`);
      }
      const isThere = value !== undefined && !EMPTY.test(value);
      // It is looked at even when it does not show: an error in it is one of the template.
      const inside = drawNodes(node.inside, side);
      return isThere === (node.is === 'if') ? inside : '';
    })
    .join('');
}

/** Whether something of the note shows in what a template says, and not only what is always there. */
function saysSomething(nodes: readonly Node[], fields: Side['fields']): boolean {
  const isThere = (name: string) => !EMPTY.test(fields.get(name) ?? '');
  return nodes.some((node) => {
    if (node.is === 'text') return false;
    if (node.is === 'field') return isThere(node.name);
    return isThere(node.name) === (node.is === 'if') && saysSomething(node.inside, fields);
  });
}

const SPOKEN = /\[sound:([^\]]+)\]|\[anki:tts(?=[\s\]])[^\]]*\].*?\[\/anki:tts\]/gs;
/** Each sound, in its order, and the mark that says where its button goes. Null is something for a voice to read. */
function takeSounds(html: string, side: 'q' | 'a'): { html: string; sounds: Array<string | null> } {
  const sounds: Array<string | null> = [];
  const without = html.replace(SPOKEN, (_, name?: string) => {
    sounds.push(name === undefined ? null : decoded(name));
    return `[anki:play:${side}:${sounds.length - 1}]`;
  });
  return { html: without, sounds };
}

/**
 * A picture, a sound or a video, and its first attribute that ends like one with the name of a file. Only when there is none
 * before the first `>` can that one be inside another attribute. Anki asks for it in one go, which takes a browser forever.
 */
const WITH_FILE =
  /<(?:img|audio|video|object|source)\b(?:[^>]+?|(?:[^>"']|"[^"]*"|'[^']*')+?)\b(?:src|data)=(?:"([^"]+)"|'([^']+)'|([^ >]+))[^>]*>/gi;
const IS_ELSEWHERE = /^https?:\/\//i;
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are not part of an address either.
const NOT_IN_ADDRESS = /[\u0000- "#<>`\u007f]/g;
const addressOf = (name: string): string =>
  name.replace(NOT_IN_ADDRESS, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
/** Notes have the names of the files as they are, and a page wants their addresses. */
const withAddresses = (html: string): string =>
  html.replace(WITH_FILE, (tag, ...names: Array<string | undefined>) => {
    const name = names.slice(0, 3).find((one) => one !== undefined) ?? '';
    return IS_ELSEWHERE.test(name) ? tag : tag.replaceAll(name, addressOf(name));
  });

const TYPED = /\[\[type:([^[\]]+?)\]\]/;
const ALL_TYPED = new RegExp(TYPED, 'g');
const LINE = '<hr id=answer>';
const IN_LINES = /(?:\n|<br\s?\/?>|<\/?div>)+/gi;

/** Where an answer is typed, the back has it to compare with. The front keeps its mark, which is where the box goes. */
function withTyped(front: string, back: string, type: AnkiNoteType, side: Side): { front: string; back: string } {
  const asked = TYPED.exec(front)?.[1];
  if (asked === undefined) return { front, back: back.replace(ALL_TYPED, '') };
  const how = asked.split(':');
  const name = how.pop() ?? '';
  const field = type.fields.find((one) => one.name === name);
  const said = side.fields.get(name) ?? '';
  const gaps = how.includes('cloze') ? [...new Set(onlyGaps(said, side.card, true))] : null;
  const right = field ? (gaps?.join(', ') ?? said) : '';
  if (!field || !right) return { front: front.replace(ALL_TYPED, ''), back: back.replace(ALL_TYPED, '') };
  const text = plainText(right.replace(SPOKEN, '').replace(IN_LINES, ' ')).trim();
  const letter = `font-family: '${field.font ?? 'Arial'}'; font-size: ${field.size ?? 20}px`;
  const shown = `<div style="${letter}"><code id=typeans>${escaped(text)}</code></div>`;
  // The line goes with the answer, and not before what is already over it.
  const hasLine = back.includes(LINE) && TYPED.test(back);
  const around = hasLine ? back.replaceAll(LINE, '') : back;
  return { front, back: around.replace(ALL_TYPED, () => (hasLine ? LINE + shown : shown)) };
}

/** What shows in the place of a side that cannot be drawn. */
function trouble(error: unknown, which: 'Front' | 'Back'): string {
  if (!(error instanceof TemplateError)) throw error;
  return `${which} template has a problem:<br>${escaped(error.message)}`;
}

/** One side of a template with only these fields, for a card that is made here. Its sounds stay as they are written. */
export function fillTemplate(
  template: string,
  fields: ReadonlyMap<string, string>,
  { isBack, front = '', ord = 0 }: { isBack: boolean; front?: string; ord?: number },
): string {
  try {
    return drawNodes(readTemplate(template), { fields, card: ord + 1, isBack, front, isPartial: true });
  } catch (error) {
    return trouble(error, isBack ? 'Back' : 'Front');
  }
}

const isBlank = '<div>The front of this card is blank.</div>';

/** The names that every template can use, unless the note has a field with that name. */
const usualFields = (type: AnkiNoteType, template: AnkiTemplate, card: AnkiNoteCard): Array<[string, string]> => [
  ['Tags', card.tags],
  ['Type', type.name],
  ['Deck', card.deck],
  ['Subdeck', card.deck.split('::').at(-1) ?? ''],
  ['CardFlag', `flag${card.flag ?? 0}`],
  ['Card', template.name],
  ['CardID', String(card.id)],
  [`c${card.ord + 1}`, '1'],
];

export function drawAnkiCard(type: AnkiNoteType, card: AnkiNoteCard): DrawnAnkiCard {
  const bodyClass = `card card${card.ord + 1}`;
  const template = type.cards[type.isCloze ? 0 : card.ord];
  if (!template) return { front: isBlank, back: isBlank, bodyClass, sounds: { front: [], back: [] } };
  const fields = new Map([
    ...usualFields(type, template, card),
    ...type.fields.map(({ name }, at): [string, string] => [name, card.values[at] ?? '']),
  ]);
  const side: Side = { fields, card: card.ord + 1, isBack: false, front: '' };

  let which: 'Front' | 'Back' = 'Front';
  let drawn: { front: string; back: string; sounds: AnkiCardSounds };
  try {
    const nodes = readTemplate(template.front);
    const question = takeSounds(drawNodes(nodes, side), 'q');
    const isEmpty = type.isCloze ? !gapNumbers(card.values).includes(side.card) : !saysSomething(nodes, fields);
    if (isEmpty) {
      drawn = { front: question.html + isBlank, back: isBlank, sounds: { front: question.sounds, back: [] } };
    } else {
      which = 'Back';
      const nodesBack = readTemplate(template.back);
      const answer = takeSounds(drawNodes(nodesBack, { ...side, isBack: true, front: question.html }), 'a');
      const sounds = { front: question.sounds, back: answer.sounds };
      drawn = { front: question.html, back: answer.html, sounds };
    }
  } catch (error) {
    const said = trouble(error, which);
    return { front: said, back: said, bodyClass, sounds: { front: [], back: [] } };
  }
  const { front, back } = withTyped(withAddresses(drawn.front), withAddresses(drawn.back), type, side);
  return { front, back, bodyClass, sounds: drawn.sounds };
}
