import { commonWordsOf, type SourceName, type StudySource } from '@brigadasos/nadeshiko-shared/studyApi';
import { partTexts, sourceKind } from '~/utils/studyDecks';

/** What a source of study is called on screen. */
export function useStudySourceName() {
  const { t, te } = useI18n();
  const { formatNumber } = useFormat();
  const { mediaName } = useMediaName();

  const listName = (list: string) => {
    if (/^jlpt-n[1-5]$/.test(list)) return `JLPT ${list.slice(5).toUpperCase()}`;
    const words = commonWordsOf(list);
    if (words > 0) return t('study.lists.common', { count: formatNumber(words) });
    return te(`study.lists.${list}`) ? t(`study.lists.${list}`) : list;
  };

  /** The list, the collection, the text or the show, and which part of the show, if not all of it. */
  const sourceTitle = ({ kanji, list, collection, text, media }: SourceName): string =>
    kanji ? kanji.name : list ? listName(list) : (collection?.name ?? text?.name ?? (media ? mediaName(media) : ''));
  const sourcePart = ({ kanji, media, episode }: SourceName): string => {
    if (kanji?.unit === 'kana') return '';
    if (kanji) return [t(`study.kanji.${kanji.unit ?? 'character'}`), t(`study.kanji.${kanji.skill}`)].join(' · ');
    return episode === undefined || !media || media.film ? '' : t(partTexts(media).one, { number: episode });
  };
  const sourceName = (source: SourceName): string =>
    [sourceTitle(source), sourcePart(source)].filter(Boolean).join(' · ');

  /** What it is, and how long: "Anime", "28 episodes". */
  const sourceFacts = (source: SourceName): string[] => {
    const { media, episode } = source;
    const count = episode === undefined && media && !media.film ? media.episodes : 0;
    return [t(sourceKind(source)), ...(count > 1 ? [t(partTexts(media).all, { count }, count)] : [])];
  };

  /** "12 of 104 kana", for a course of them. */
  const kanaRead = ({ learned, total }: NonNullable<StudySource['kana']>): string =>
    t('study.kana.progress', { count: formatNumber(learned), total: formatNumber(total) });

  return { listName, kanaRead, sourceName, sourceTitle, sourcePart, sourceFacts };
}
