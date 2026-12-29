import { expect, test, vi } from 'vitest';
import { studyI18n } from '../../test/study-i18n';
import type { SourceName } from '~/utils/study';
import { useStudySourceName } from './useStudySourceName';

vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: (value: number) => value.toLocaleString('en') }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (media: { nameEn: string }) => media.nameEn }));

const SHOW = { publicId: 'x', slug: null, nameEn: 'Bocchi', nameJa: '', nameRomaji: '', coverUrl: '' };
const media = { ...SHOW, category: 'ANIME', episodes: 12, film: false };
const film = { ...media, nameEn: 'Suzume', episodes: 1, film: true };
test.each<[SourceName, string, string[]]>([
  [{ list: 'starter-1500' }, 'First 1,500 words', ['Word list']],
  [{ list: 'common-2000' }, '2,000 common words', ['Word list']],
  [{ list: 'jlpt-n4' }, 'JLPT N4', ['Word list']],
  [{ list: 'a-later-list' }, 'a-later-list', ['Word list']],
  [{ collection: { publicId: 'c', name: 'Mine' } }, 'Mine', ['Collection']],
  [{ text: { id: 4, name: 'A song' } }, 'A song', ['Text']],
  [{ media }, 'Bocchi', ['Anime', '12 episodes']],
  [{ media, episode: 0 }, 'Bocchi · Episode 0', ['Anime']],
  // A film is its only episode.
  [{ media: film }, 'Suzume', ['Film']],
  [{ media: film, episode: 1 }, 'Suzume', ['Film']],
])('%o is called %s', (source, name, facts) => {
  const { sourceName, sourceFacts } = useStudySourceName();
  expect(sourceName(source)).toBe(name);
  expect(sourceFacts(source)).toEqual(facts);
});
