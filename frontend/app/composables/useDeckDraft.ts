import { commonWordsOf, DEFAULT_SOURCE_OPTIONS, type KanjiSelection } from '@brigadasos/nadeshiko-shared/studyApi';
import { type NewSource, type SourceName, type SourceOptions, sourceKey, targetOf } from '~/utils/study';

/** A source that is chosen for a deck, with the words of it that the reader wants. */
export interface DraftSource {
  key: string;
  source: SourceName;
  options: SourceOptions;
}

const usual = (): SourceOptions => ({ ...DEFAULT_SOURCE_OPTIONS, without: [] });
const isCommon = ({ list = '' }: SourceName) => commonWordsOf(list) > 0;
const sameKanji = (a?: KanjiSelection, b?: KanjiSelection) => Boolean(a && b && a.characters === b.characters);

/** The sources of a deck that is being made, in their order. */
export function useDeckDraft() {
  const sources = ref<DraftSource[]>([]);

  const has = (source: SourceName) =>
    sources.value.some((one) => one.key === sourceKey(source) || sameKanji(one.source.kanji, source.kanji));
  function add(source: SourceName) {
    // Each of these lists has all the words of the shorter ones.
    const rest = isCommon(source) ? sources.value.filter((one) => !isCommon(one.source)) : sources.value;
    sources.value = [...rest, { key: sourceKey(source), source, options: usual() }];
  }
  const remove = (key: string) => {
    sources.value = sources.value.filter((one) => one.key !== key);
  };
  const setOptions = (key: string, options: SourceOptions) => {
    sources.value = sources.value.map((one) => (one.key === key ? { ...one, options } : one));
  };
  function updateSource(key: string, source: SourceName): string {
    const nextKey = sourceKey(source);
    sources.value = sources.value.map((one) => (one.key === key ? { ...one, key: nextKey, source } : one));
    return nextKey;
  }

  return {
    sources,
    has,
    add,
    remove,
    toggle(source: SourceName) {
      const existing = sources.value.find(
        (one) => one.key === sourceKey(source) || sameKanji(one.source.kanji, source.kanji),
      );
      if (existing) remove(existing.key);
      else add(source);
    },
    clear: () => {
      sources.value = [];
    },
    setOptions,
    updateSource,
    /** What one has goes for the rest too. */
    useForAll(options: SourceOptions, kanji?: { skill: KanjiSelection['skill']; unit?: KanjiSelection['unit'] }) {
      sources.value = sources.value.map((one) => {
        const nextOptions = { ...options, without: [...options.without] };
        if (!kanji || !one.source.kanji) return { ...one, options: nextOptions };
        const { unit: _oldUnit, previous, ...rest } = one.source.kanji;
        const wordUnit = kanji.unit === 'word' || kanji.unit === 'homophones';
        const nextKanji: KanjiSelection = {
          ...rest,
          skill: kanji.skill,
          ...(wordUnit ? { unit: kanji.unit, ...(previous !== undefined && { previous }) } : {}),
        };
        const source: SourceName = { kanji: nextKanji };
        return { key: sourceKey(source), source, options: nextOptions };
      });
    },
    move(from: number, to: number) {
      const next = [...sources.value];
      next.splice(to, 0, ...next.splice(from, 1));
      sources.value = next;
    },
    /** As the server takes them. */
    asked: computed((): NewSource[] =>
      sources.value.flatMap(({ source, options }) => {
        const target = targetOf(source);
        return target ? [{ ...target, options }] : [];
      }),
    ),
  };
}
