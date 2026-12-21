import type { Media } from '@brigadasos/nadeshiko-sdk';

export function useMediaLabels() {
  const { t } = useI18n();

  function categoryLabel(category: string | undefined): string {
    switch (category) {
      case 'ANIME':
        return t('searchContainer.categoryAnime');
      case 'JDRAMA':
        return t('searchContainer.categoryLiveaction');
      case 'YOUTUBE':
        return t('searchContainer.categoryYoutube');
      case 'AUDIOBOOK':
        return t('searchContainer.categoryAudiobook');
      default:
        return t('searchContainer.categoryAnime');
    }
  }

  function mediaReleaseLabel(mediaInfo: Media): string | null {
    if (mediaInfo.seasonYear) return String(mediaInfo.seasonYear);
    if (mediaInfo.startDate) return mediaInfo.startDate.slice(0, 4);
    return null;
  }

  function optionLabel(key: string, value: string) {
    if (key === 'category') return categoryLabel(value);
    if (key === 'difficulty' && ['EASY', 'MEDIUM', 'HARD'].includes(value)) {
      return t(`mediaBrowse.filters.difficultyOptions.${value}`);
    }
    if (key === 'length' && ['SHORT', 'MEDIUM', 'LONG'].includes(value)) {
      return t(`mediaBrowse.filters.lengthOptions.${value}`);
    }
    if (key === 'sort') {
      return t(`mediaBrowse.filters.sortOptions.${value || 'default'}`);
    }
    if (
      (key === 'season' && ['WINTER', 'SPRING', 'SUMMER', 'FALL'].includes(value)) ||
      (key === 'format' && value === 'MOVIE')
    )
      return t(`mediaBrowse.filters.${value}`);
    return value.replaceAll('_', ' ');
  }

  return { categoryLabel, mediaReleaseLabel, optionLabel };
}
