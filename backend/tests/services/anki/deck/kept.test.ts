import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { packCard, sampleOf, unpackCard } from '@app/services/anki/deck/content';
import { typeOfFile } from '@app/services/anki/deck/fileType';
import { deckOfPass, passFor } from '@app/services/anki/deck/pass';

const DAY = 86_400_000;

describe('the cards of a template', () => {
  const template = randomBytes(60_000).toString('hex');
  const card = (word: string) => ({
    front: `<div>${template}</div>${word}`,
    back: `${word}<hr id=answer>\ud83d\ude3a [anki:play:a:0]`,
    bodyClass: 'card card1',
    sounds: { front: [], back: [`${word}.mp3`, null] },
  });

  it('take only what each one adds, and come back whole', async () => {
    const sample = sampleOf(card('猫'));
    const packed = await packCard(card('犬'), sample);
    expect(packed.length).toBeLessThan(300);
    expect(await unpackCard(packed, sample)).toEqual(card('犬'));
  });

  it('come back whole even without a first card to lean on', async () => {
    const small = { front: '', back: '', bodyClass: '', sounds: { front: [], back: [] } };
    expect(await unpackCard(await packCard(small, Buffer.alloc(0)), Buffer.alloc(0))).toEqual(small);
  });
});

describe('the pass', () => {
  const now = Date.UTC(2026, 11, 23, 23, 59);

  it('opens its deck for a week, and is the same all day', () => {
    const pass = passFor(41, now);
    expect(passFor(41, now - 20 * 3_600_000)).toBe(pass);
    expect(deckOfPass(pass, now)).toBe(41);
    expect(deckOfPass(pass, now + 7 * DAY)).toBe(41);
    expect(deckOfPass(pass, now + 8 * DAY)).toBeNull();
    // One of tomorrow has not been given to anybody.
    expect(deckOfPass(passFor(41, now + DAY), now)).toBeNull();
  });

  it('opens nothing once a letter of it is changed', () => {
    const pass = passFor(41, now);
    const [deck = '', day = '', signature = ''] = pass.split('.');
    const other = signature.startsWith('A') ? 'B' : 'A';
    for (const altered of [
      `${(42).toString(36)}.${day}.${signature}`,
      `${deck}.${(Number.parseInt(day, 36) - 1).toString(36)}.${signature}`,
      `${deck}.${day}.${other}${signature.slice(1)}`,
      `${deck}.${day}.`,
      `0${pass}`,
      pass.toUpperCase(),
      '',
      '..',
    ]) {
      expect(deckOfPass(altered, now), altered).toBeNull();
    }
  });
});

describe('what a file is', () => {
  const png = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');

  it.each([
    ['猫.JPG', png, 'image/jpeg'],
    ['voice.mp3', png, 'audio/mpeg'],
    ['_style.css', png, 'text/css; charset=utf-8'],
    ['no-extension', png, 'image/png'],
    ['picture.php', png, 'image/png'],
    ['sound', Buffer.from('RIFF\x00\x00\x00\x00WAVEfmt ', 'latin1'), 'audio/wav'],
    ['page.html', Buffer.from('<h1>'), 'text/plain; charset=utf-8'],
    ['notes.txt', Buffer.from('\xff\xfe', 'latin1'), 'text/plain; charset=utf-8'],
    ['empty', Buffer.alloc(0), 'text/plain; charset=utf-8'],
  ])('%s', (name, content, type) => {
    expect(typeOfFile(name, content)).toBe(type);
  });
});
