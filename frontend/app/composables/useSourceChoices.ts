import {
  mdiFormatListBulleted,
  mdiFormatListNumbered,
  mdiLightbulbOnOutline,
  mdiMovieOpenOutline,
  mdiRepeat,
  mdiShuffleVariant,
  mdiSwapHorizontal,
  mdiTrendingUp,
} from '@mdi/js';
import {
  type NEW_WORD_ORDERS,
  SOURCE_SCENES,
  type SourceOptions,
  STARTER_LIST,
} from '@brigadasos/nadeshiko-shared/studyApi';
import type { SourceName } from '~/utils/study';

export type NewWordOrder = (typeof NEW_WORD_ORDERS)[number];
type What = SourceOptions['what'];
type First = SourceOptions['order'];

export const isShow = ({ list, collection, kanji }: SourceName) => !list && !collection && !kanji;

/** What a source can be asked for: which of its words, which go first, and how the ones of a deck share the day. The
 * order that opens the most sentences is part of Plus (`withoutPlus`), and says so. */
export function useSourceChoices() {
  const { t } = useI18n();

  const whats: Record<What, { icon: string }> = {
    all: { icon: mdiFormatListBulleted },
    cover: { icon: mdiLightbulbOnOutline },
    times: { icon: mdiRepeat },
    common: { icon: mdiTrendingUp },
    story: { icon: mdiMovieOpenOutline },
  };
  const whatOf = (source: SourceName) => {
    const all: What[] = isShow(source) ? ['all', 'cover', 'times', 'common', 'story'] : ['all', 'common'];
    return all.map((value) => ({
      value,
      icon: whats[value].icon,
      label: t(`study.source.what.${value}`),
      about: t(`study.source.what.${value}About`),
    }));
  };
  const firstOf = (source: SourceName): Array<{ value: First; label: string; about: string; plus?: boolean }> => {
    if (source.kanji) {
      const wordUnit = source.kanji.unit === 'word' || source.kanji.unit === 'homophones';
      return [
        { value: 'usual' as const, label: t('study.kanji.orderLevel'), about: t('study.kanji.orderLevelAbout') },
        ...(wordUnit
          ? [
              {
                value: 'common' as const,
                label: t('study.source.first.common'),
                about: t('study.source.first.commonAbout'),
              },
            ]
          : []),
        { value: 'random' as const, label: t('study.source.first.random'), about: t('study.source.first.randomAbout') },
      ];
    }
    const ofList = source.list === STARTER_LIST ? 'listed' : 'common';
    const usual = isShow(source) ? 'useful' : source.list ? ofList : 'given';
    const rest: First[] = isShow(source)
      ? ['story', 'said', 'common', 'random']
      : source.list
        ? ['random']
        : ['common', 'random'];
    const choice = (value: First, name: string) => ({
      value,
      plus: value === 'usual' && isShow(source),
      label: t(`study.source.first.${name}`),
      about: t(`study.source.first.${name}About`),
    });
    return [choice('usual', usual), ...rest.map((value) => choice(value, value))];
  };

  const orders = computed(() => {
    const icons: Record<NewWordOrder, string> = {
      list: mdiFormatListNumbered,
      turns: mdiSwapHorizontal,
      random: mdiShuffleVariant,
      common: mdiTrendingUp,
    };
    return (['list', 'turns', 'random', 'common'] as const).map((value) => ({
      value,
      icon: icons[value],
      label: t(`study.order.${value}`),
      about: t(`study.order.${value}About`),
    }));
  });

  const scenes = computed(() => SOURCE_SCENES.map((value) => ({ value, label: t(`study.source.scenes.${value}`) })));

  return { whatOf, firstOf, orders, scenes };
}

/** A deck that mixes the words of its sources says which one is next, and not each of them. */
export const isMixed = (order: NewWordOrder, sources: number): boolean =>
  sources > 1 && (order === 'random' || order === 'common');
