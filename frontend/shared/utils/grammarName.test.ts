import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GRAMMAR_LEVEL_PARAM, GRAMMAR_NAME_OVERRIDES, grammarName } from './grammarName';

/** Every grammar point with a lesson, read from the backend's YAML: the names must stay unique as points are added. */
const POINTS_DIR = join(__dirname, '../../../backend/app/services/grammar/points');
const field = (text: string, name: string) => text.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'))?.[1]?.trim();
const allPoints = readdirSync(POINTS_DIR, { withFileTypes: true })
  .filter((dir) => dir.isDirectory() && !dir.name.startsWith('_'))
  .flatMap((dir) =>
    readdirSync(join(POINTS_DIR, dir.name))
      .filter((file) => file.endsWith('.yml') && !file.startsWith('_'))
      .map((file) => readFileSync(join(POINTS_DIR, dir.name, file), 'utf8')),
  )
  .map((text) => ({
    slug: field(text, 'slug')!,
    searchSlug: field(text, 'search_as') || field(text, 'slug')!,
    pattern: field(text, 'pattern')!,
    lesson: field(text, 'lesson') !== 'false',
  }));
const lessons = allPoints.filter((point) => point.lesson);

describe('grammarName', () => {
  it('keeps the pattern without its 〜, circled number, note, question mark or second form', () => {
    expect(grammarName('desu', 'です')).toBe('です');
    expect(grammarName('te-mo-ii', '〜てもいい')).toBe('てもいい');
    expect(grammarName('ga-aru-iru', '〜がある・〜がいる')).toBe('がある');
    expect(grammarName('tari-tari', '〜たり〜たりする')).toBe('たり〜たりする');
    expect(grammarName('x', '〜ている ②')).toBe('ている');
    expect(grammarName('x', '〜の?')).toBe('の');
    expect(grammarName('x', '〜から (reason)')).toBe('から');
  });

  it('takes the override of a point whose pattern another point shares', () => {
    expect(grammarName('kara-because', '〜から (reason)')).toBe('から-理由');
    expect(grammarName('kara-from', 'から')).toBe('から-起点');
  });

  it('gives every lesson a distinct name that is safe as one path segment', () => {
    expect(lessons.length).toBeGreaterThan(50);
    const names = lessons.map((point) => grammarName(point.slug, point.pattern));
    const repeated = names.filter((name, at) => names.indexOf(name) !== at);
    expect(repeated).toEqual([]);
    for (const name of names) {
      expect(name).not.toBe('');
      expect(name).not.toMatch(GRAMMAR_LEVEL_PARAM);
      expect(name).not.toMatch(/[/?#%&\s]/);
    }
  });

  it('gives every grammar point a distinct URL-safe name', () => {
    const names = allPoints.map((point) => grammarName(point.slug, point.pattern));
    const repeated = names.filter((name, at) => names.indexOf(name) !== at);
    expect(repeated).toEqual([]);
    for (const name of names) {
      expect(name).not.toBe('');
      expect(name).not.toMatch(/[/?#%&\s()（）]/);
    }
  });

  it('has no override for a point that no longer exists', () => {
    const slugs = new Set(allPoints.map((point) => point.slug));
    expect(Object.keys(GRAMMAR_NAME_OVERRIDES).filter((slug) => !slugs.has(slug))).toEqual([]);
  });
});
