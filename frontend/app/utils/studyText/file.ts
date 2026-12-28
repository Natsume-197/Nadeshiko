import { STUDY_TEXT_LIMITS } from '@brigadasos/nadeshiko-shared/study';
import { openZip, type ZipFile } from '~/utils/unzip';
import { sentencesOf, sentencesOfFile } from './sentences';

/** Reads a text of the reader's on their device: subtitles, books, pages and plain text. */

export interface ReadText {
  name: string;
  sentences: string[];
  /** It had more than fit. */
  cut: boolean;
}

/** `none`: nothing in Japanese; `tooBig`: more than a text would ever be; `damaged`: a book that cannot be opened. */
export type TextProblem = 'none' | 'tooBig' | 'damaged';
export class UnusableTextError extends Error {
  constructor(readonly problem: TextProblem) {
    super(`unusable text: ${problem}`);
    this.name = 'UnusableTextError';
  }
}

/** Of a file with nothing but text, or of a chapter: a long novel has two million bytes. */
const LARGEST_TEXT = 30_000_000;
const ZIP_START = 'PK\u0003\u0004';
const KANA = /[\u3041-\u30ff]/g;
/** The subtitles of a season come in one file, and so do the books of Aozora Bunko. */
const TEXT_IN_ZIP = /^(?!__MACOSX\/).*\.(?:srt|ass|ssa|vtt|txt|x?html?)$/i;
const inOrder = new Intl.Collator('ja', { numeric: true });

/** Old Japanese files are in Shift JIS or EUC-JP and do not say so. */
export function decodeText(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const read = (encoding: string): string | null => {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  };
  const unicode = read('utf-8');
  if (unicode !== null) return unicode;
  const [best] = ['shift_jis', 'euc-jp']
    .flatMap((encoding) => read(encoding) ?? [])
    .map((text) => ({ text, kana: text.match(KANA)?.length ?? 0 }))
    .sort((a, b) => b.kana - a.kana);
  return best?.text ?? new TextDecoder().decode(bytes);
}

const parse = (markup: string, type: 'application/xhtml+xml' | 'text/xml' | 'text/html'): Document =>
  new DOMParser().parseFromString(markup, type);

const NOT_READ = 'rt, rp, script, style, head, title, nav';
const BLOCKS = 'p, div, li, h1, h2, h3, h4, h5, h6, br, tr, td, dt, dd, blockquote, section, article, figcaption';

/** The text of a page, a paragraph on each line, without the readings over its words. */
export function textOfPage(markup: string): string {
  // Read as HTML, a tag that closes itself (<title/>) would swallow what comes after it.
  const strict = parse(markup, 'application/xhtml+xml');
  const page = strict.querySelector('parsererror') || !strict.body ? parse(markup, 'text/html') : strict;
  for (const element of page.querySelectorAll(NOT_READ)) element.remove();
  const texts = page.createTreeWalker(page.body, 4 /* SHOW_TEXT */);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    node.nodeValue = (node.nodeValue ?? '').replace(/\s*\n\s*/g, '');
  }
  for (const element of page.querySelectorAll(BLOCKS)) {
    element.before('\n');
    element.after('\n');
  }
  return page.body.textContent ?? '';
}

const sentencesIn = (text: string): string[] =>
  /^\s*(?:<\?xml|<!doctype html|<html)/i.test(text) ? sentencesOf(textOfPage(text)) : sentencesOfFile(text);

/** What a zip has to read: the chapters of a book in their order, or the texts and subtitles put together in it. */
async function readZip(files: Map<string, ZipFile>): Promise<{ title: string | null; sentences: string[] }> {
  const open = async (path: string): Promise<string | null> => {
    const file = files.get(path);
    if (!file) return null;
    if (file.size > LARGEST_TEXT) throw new UnusableTextError('tooBig');
    return decodeText(await file.read());
  };
  if (!files.has('META-INF/container.xml')) {
    const texts = [...files.keys()].filter((path) => TEXT_IN_ZIP.test(path)).sort(inOrder.compare);
    if (texts.length === 0) throw new UnusableTextError('damaged');
    const sentences: string[] = [];
    for (const path of texts) {
      if (sentences.length > STUDY_TEXT_LIMITS.total) break;
      sentences.push(...sentencesIn((await open(path)) ?? ''));
    }
    return { title: null, sentences };
  }
  const container = await open('META-INF/container.xml');
  const listPath = container && parse(container, 'text/xml').querySelector('rootfile')?.getAttribute('full-path');
  const list = listPath ? await open(listPath) : null;
  if (!listPath || !list) throw new UnusableTextError('damaged');
  const book = parse(list, 'text/xml');
  const hrefs = new Map(
    [...book.querySelectorAll('manifest > item')].map((item) => [item.getAttribute('id'), item.getAttribute('href')]),
  );
  const sentences: string[] = [];
  for (const place of book.querySelectorAll('spine > itemref')) {
    const href = hrefs.get(place.getAttribute('idref'));
    if (!href) continue;
    // Its address goes from the list's own folder.
    const { pathname } = new URL(href, `file:///${listPath.split('/').map(encodeURIComponent).join('/')}`);
    const chapter = await open(decodeURIComponent(pathname.slice(1)));
    if (chapter) sentences.push(...sentencesOf(textOfPage(chapter)));
    if (sentences.length > STUDY_TEXT_LIMITS.total) break;
  }
  return { title: book.getElementsByTagName('dc:title')[0]?.textContent?.trim() || null, sentences };
}

export async function readTextFile(file: File): Promise<ReadText> {
  const name = file.name.replace(/\.[a-z\d]{1,5}$/i, '').replace(/\.(ja|jpn?|japanese)$/i, '');
  const isZip = (await file.slice(0, ZIP_START.length).text()) === ZIP_START;
  if (isZip) {
    const files = await openZip(file).catch(() => {
      throw new UnusableTextError('damaged');
    });
    const { title, sentences } = await readZip(files);
    return named(title ?? name, sentences);
  }
  if (file.size > LARGEST_TEXT) throw new UnusableTextError('tooBig');
  return named(name, sentencesIn(decodeText(new Uint8Array(await file.arrayBuffer()))));
}

/** A text without a name is called by how it begins. */
export function readPasted(text: string): ReadText {
  const sentences = sentencesOfFile(text);
  return named(sentences[0]?.slice(0, 30) ?? '', sentences);
}

function named(name: string, sentences: string[]): ReadText {
  if (sentences.length === 0) throw new UnusableTextError('none');
  return {
    name: name.trim().slice(0, STUDY_TEXT_LIMITS.name) || (sentences[0]?.slice(0, 30) ?? ''),
    sentences: sentences.slice(0, STUDY_TEXT_LIMITS.total),
    cut: sentences.length > STUDY_TEXT_LIMITS.total,
  };
}
