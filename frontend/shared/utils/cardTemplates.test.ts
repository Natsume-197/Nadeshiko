import { describe, expect, test } from 'vitest';
import { licenseNotice, TEMPLATE_PACKAGES, type TemplatePackage } from '../../cards/packages';
import { sliceCharacters, unicodeRange } from '../../scripts/fontSlices';
import { CARD_TEMPLATE_IDS, CARD_TEMPLATES, cardTemplatePath, isCardTemplate } from './cardTemplates';

describe('the community templates', () => {
  test('go by the names the settings keep', () => {
    expect(CARD_TEMPLATE_IDS).toEqual(['kiku', 'lapis', 'senren']);
    expect(isCardTemplate('kiku')).toBe(true);
    // Ours is not one of them, and neither is what every object has.
    expect(['nadeshiko', 'toString', '', null].map(isCardTemplate)).toEqual([false, false, false, false]);
  });

  test('change address with each version and with each way we prepare it, so a browser never mixes two', () => {
    expect(cardTemplatePath('senren')).toMatch(/^\/t\/senren\/5\.1\.0-\d+\/$/);
  });

  test.each(CARD_TEMPLATE_IDS)('%s is downloaded from the release its version says', (id) => {
    const { package: file, license } = TEMPLATE_PACKAGES[id];
    expect(file.url).toContain(CARD_TEMPLATES[id].version);
    expect(license.url).toContain(CARD_TEMPLATES[id].version);
    expect(file.url.startsWith(CARD_TEMPLATES[id].project)).toBe(true);
  });

  test('every copy says whose it is, whether we changed it and under what terms', () => {
    expect(licenseNotice('lapis').split('\n')).toEqual([
      'Lapis 1.7.0, a card design for Anki',
      'https://github.com/donkuri/lapis',
      'Copyright (c) the authors of Lapis',
      '',
      'Handed out unchanged by Nadeshiko (https://nadeshiko.co).',
      'License: GPL-3.0, in full below.',
      '',
    ]);
    expect(licenseNotice('senren')).toMatch(
      /^Changed by Nadeshiko \(.+\) on 20\d\d-\d\d-\d\d: its notes button has a free icon/m,
    );
  });

  test.each(CARD_TEMPLATE_IDS)('%s says what we changed when any of its files is not its own', (id) => {
    const { files, others = [], changes, fonts, changed }: TemplatePackage = TEMPLATE_PACKAGES[id];
    const touched = Boolean(changes || fonts || others.some(({ name }) => files.includes(name)));
    expect(changed !== undefined).toBe(touched);
  });
});

describe('a font in slices', () => {
  const codes = (text: string) => [...text].map((char) => char.codePointAt(0) as number);

  test('has every character once: letters and kana, then common kanji, then the rest', () => {
    const slices = sliceCharacters(codes('A人あ何。鬱龘'));
    expect(slices).toEqual([codes('Aあ。'), codes('人何'), codes('鬱龘')]);
  });

  test('common kanji go by the hundred and rare ones by 250', () => {
    // The first block of kanji in Unicode: some common, most not.
    const slices = sliceCharacters(Array.from({ length: 2000 }, (_, index) => 0x4e00 + index));
    expect(slices.flat()).toHaveLength(2000);
    expect(slices[0]).toHaveLength(100);
    expect(slices.at(-2)).toHaveLength(250);
  });

  test('names its characters the way style sheets do', () => {
    expect(unicodeRange(codes('ぃあい人'))).toBe('U+3042-3044,U+4EBA');
  });
});
