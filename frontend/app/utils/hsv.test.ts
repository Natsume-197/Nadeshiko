import { expect, test } from 'vitest';
import { hexToHsv, hsvToHex } from './hsv';

test.each(['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#8466e8', '#161b16', '#d2602a'])(
  '%s comes back as it was',
  (hex) => {
    expect(hsvToHex(hexToHsv(hex))).toBe(hex);
  },
);

test('the end of the hues is its beginning', () => {
  expect(hsvToHex({ h: 360, s: 1, v: 1 })).toBe('#ff0000');
});
