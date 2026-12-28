import { commonWordsOf, DEFAULT_SOURCE_OPTIONS } from '@brigadasos/nadeshiko-shared/studyApi';
import { type NewSource, type SourceName, type SourceOptions, sourceKey, targetOf } from '~/utils/study';

/** A source that is chosen for a deck, with the words of it that the reader wants. */
export interface DraftSource {
  key: string;
  source: SourceName;
  options: SourceOptions;
}

const usual = (): SourceOptions => ({ ...DEFAULT_SOURCE_OPTIONS, without: [] });
const isCommon = ({ list = '' }: SourceName) => commonWordsOf(list) > 0;

/** The sources of a deck that is being made, in their order. */
export function useDeckDraft() {
  const sources = ref<DraftSource[]>([]);

  const has = (source: SourceName) => sources.value.some(({ key }) => key === sourceKey(source));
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

  return {
    sources,
    has,
    add,
    remove,
    toggle: (source: SourceName) => (has(source) ? remove(sourceKey(source)) : add(source)),
    clear: () => {
      sources.value = [];
    },
    setOptions,
    /** What one has goes for the rest too. */
    useForAll(options: SourceOptions) {
      sources.value = sources.value.map((one) => ({ ...one, options: { ...options, without: [...options.without] } }));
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
