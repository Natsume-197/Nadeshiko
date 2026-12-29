import { escapeHtml } from '~/utils/ankiWord';
import type { YomitanElementNode, YomitanNode } from '~/utils/wordCard';

/** What a dictionary's own layout may be made of. The server took the rest out when it indexed the dictionary; this is the
 * second look. */
export const YOMITAN_TAGS = new Set([
  'span',
  'div',
  'ol',
  'ul',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'ruby',
  'rt',
  'rp',
  'br',
  'a',
  'details',
  'summary',
  'p',
]);

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

function styleOf(style: Record<string, string> = {}): string {
  return Object.entries(style)
    .filter(([name, value]) => /^[a-zA-Z-]+$/.test(name) && !/[;{}]/.test(String(value)))
    .map(([name, value]) => `${kebab(name)}:${value}`)
    .join(';');
}

function elementHtml(node: YomitanElementNode): string {
  const lower = node.tag.toLowerCase();
  const tag = YOMITAN_TAGS.has(lower) ? lower : 'span';
  if (tag === 'br') return '<br>';
  const attributes: Array<[string, string | number | undefined]> = [
    ['style', styleOf(node.style) || undefined],
    ['lang', node.lang],
    ['title', node.title],
    ['colspan', node.colSpan],
    ['rowspan', node.rowSpan],
    // One that leads to another entry of Yomitan leads nowhere from a card.
    ['href', tag === 'a' && /^https?:\/\//.test(node.href ?? '') ? node.href : undefined],
    // By this name the templates know the parts of the dictionaries that they give a style to.
    ...Object.entries(node.data ?? {})
      .filter(([name]) => /^[\p{L}\p{N}_-]+$/u.test(name))
      .map(([name, value]): [string, string] => [
        `data-${kebab(`sc${name.charAt(0).toUpperCase()}${name.slice(1)}`)}`,
        String(value),
      ]),
  ];
  const written = attributes
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ` ${name}="${escapeHtml(String(value))}"`)
    .join('');
  const open = tag === 'details' && node.open ? ' open' : '';
  return `<${tag}${written}${open}>${node.content === undefined ? '' : yomitanHtml(node.content)}</${tag}>`;
}

/** A definition with the layout of its dictionary, as Yomitan writes it into an Anki card. */
export function yomitanHtml(content: YomitanNode | YomitanNode[]): string {
  return (Array.isArray(content) ? content : [content])
    .map((node) => (typeof node === 'string' ? escapeHtml(node).replace(/\r?\n/g, '<br>') : elementHtml(node)))
    .join('');
}
