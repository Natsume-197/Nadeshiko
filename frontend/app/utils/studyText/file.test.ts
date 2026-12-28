// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';
import { STUDY_TEXT_LIMITS } from '@brigadasos/nadeshiko-shared/study';
import { zipParts } from '~/utils/zip';
import { decodeText, readPasted, readTextFile, textOfPage, UnusableTextError } from './file';

const bytes = (text: string) => new TextEncoder().encode(text);
const zipFile = (name: string, files: Record<string, string>) =>
  new File(zipParts(Object.entries(files).map(([path, text]) => ({ name: path, data: bytes(text) }))), name);

const CONTAINER =
  '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/本 1.opf"/></rootfiles></container>';
const book = (title: string, chapters: Record<string, string>, order: string[]) => ({
  mimetype: 'application/epub+zip',
  'META-INF/container.xml': CONTAINER,
  'OEBPS/本 1.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>${title}</dc:title></metadata><manifest>${Object.keys(
    chapters,
  )
    .map((href, i) => `<item id="c${i}" href="${encodeURI(href)}"/>`)
    .join('')}</manifest><spine>${order.map((id) => `<itemref idref="${id}"/>`).join('')}</spine></package>`,
  ...Object.fromEntries(Object.entries(chapters).map(([href, body]) => [`OEBPS/${href}`, page(body)])),
});
const page = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>章</title></head><body>${body}</body></html>`;

describe('a book', () => {
  test('is read in its own order, whatever the order of its files, with the name inside it', async () => {
    const file = zipFile(
      'x.epub',
      book(
        '吾輩は猫である',
        {
          'text/二.xhtml': '<p>名前はまだ無い。</p>',
          'text/一.xhtml': '<h1>第一章</h1><p>吾輩は<ruby>猫<rt>ねこ</rt></ruby>である。</p>',
        },
        ['c1', 'gone', 'c0'],
      ),
    );
    expect(await readTextFile(file)).toEqual({
      name: '吾輩は猫である',
      sentences: ['第一章', '吾輩は猫である。', '名前はまだ無い。'],
      cut: false,
    });
  });

  test('put together with others in a zip is read after the ones before it', async () => {
    const cue = (said: string) => `1\n00:00:01,000 --> 00:00:02,000\n${said}`;
    const season = zipFile('ひなまつり.zip', {
      '10.srt': cue('十話'),
      '2.srt': cue('二話'),
      '__MACOSX/2.srt': cue('影'),
      'cover.jpg': 'x',
    });
    expect(await readTextFile(season)).toEqual({ name: 'ひなまつり', sentences: ['二話', '十話'], cut: false });
  });

  test('that is only a zip, or is cut short, says it could not be opened', async () => {
    const whole = zipFile('x.epub', { 'photo.jpg': 'x' });
    const half = new File([await whole.slice(0, 40).arrayBuffer()], 'x.epub');
    for (const file of [whole, half]) {
      await expect(readTextFile(file)).rejects.toEqual(expect.objectContaining({ problem: 'damaged' }));
    }
  });
});

describe('a file that is only text', () => {
  test('is named as the file, without its ending or its language', async () => {
    const srt = new File(['1\n00:00:01,000 --> 00:00:02,000\nおはよう'], '[Group] ひなまつり 01.ja.srt');
    expect(await readTextFile(srt)).toEqual({ name: '[Group] ひなまつり 01', sentences: ['おはよう'], cut: false });
  });

  test('can be a page', async () => {
    const html = new File(
      ['<!DOCTYPE html><title>題</title><script>var 猫</script><p>犬だ。</p><p>鳥だ。</p>'],
      'a.html',
    );
    expect((await readTextFile(html)).sentences).toEqual(['犬だ。', '鳥だ。']);
  });

  test('without Japanese, or far too big, is refused', async () => {
    await expect(readTextFile(new File(['Hello there'], 'a.txt'))).rejects.toEqual(new UnusableTextError('none'));
    const movie = new File(['x'], 'a.mkv');
    Object.defineProperty(movie, 'size', { value: 4_000_000_000 });
    await expect(readTextFile(movie)).rejects.toEqual(expect.objectContaining({ problem: 'tooBig' }));
  });
});

describe('the bytes of a text', () => {
  const NEKO = 'ねこ';
  test.each([
    ['UTF-8 with its mark', [0xef, 0xbb, 0xbf, ...bytes(NEKO)]],
    ['UTF-16 from Windows', [0xff, 0xfe, 0x6d, 0x30, 0x53, 0x30]],
    ['UTF-16 the other way round', [0xfe, 0xff, 0x30, 0x6d, 0x30, 0x53]],
    ['Shift JIS', [0x82, 0xcb, 0x82, 0xb1]],
    ['EUC-JP', [0xa4, 0xcd, 0xa4, 0xb3]],
  ])('%s', (_name, data) => {
    expect(decodeText(Uint8Array.from(data))).toBe(NEKO);
  });
});

test('a paragraph written over several lines is one, and what a page repeats at its side is left out', () => {
  const text = textOfPage(page('<nav>目次</nav><div>猫が\n   鳴いた。<br/>犬も<b>鳴</b>いた。</div>'));
  expect(text.split('\n').filter(Boolean)).toEqual(['猫が鳴いた。', '犬も鳴いた。']);
});

test('a pasted text is called by how it begins, and a very long one is cut', () => {
  expect(readPasted('猫だ。犬だ。')).toEqual({ name: '猫だ。', sentences: ['猫だ。', '犬だ。'], cut: false });
  const long = readPasted('猫だ。'.repeat(STUDY_TEXT_LIMITS.total + 1));
  expect([long.sentences.length, long.cut]).toEqual([STUDY_TEXT_LIMITS.total, true]);
  expect(() => readPasted('  ')).toThrow(UnusableTextError);
});
