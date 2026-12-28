import { givesWay, isSameTree, MAX_ANKI_DECKS } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { useDocumentVisibility } from '@vueuse/core';

/** The decks of the reader's Anki that can come here, and what is missing before they can. `justLinked`: they have said
 * here that an Anki is theirs. It takes some seconds to hear it, and then it tells what decks it has. */
export function useAnkiOffers(anki: ReturnType<typeof useAnkiDeck>, justLinked = false) {
  const { t } = useI18n();
  const addon = useAnkiAddon();
  const { known, decks, failed, load, lookWhile } = anki;

  /** Nobody could say whether an Anki is connected. */
  const isUnheard = ref(false);
  async function ask() {
    isUnheard.value = !(await addon.load());
  }
  const askAgain = () => Promise.all([ask(), load()]);
  onMounted(ask);
  // They connect it in Anki and in another tab, and come back to this one.
  watch(useDocumentVisibility(), (now) => {
    if (now === 'visible') void ask();
  });
  // One that has just been connected has decks to tell.
  watch(addon.isLinked, load);
  const isLinked = computed(() => justLinked || addon.isLinked.value);
  lookWhile(() => isLinked.value && known.value?.names.length === 0);

  const here = computed(() => decks.value.filter((deck) => !givesWay(deck)));
  /** One that is here is only offered again when that puts right what it lacks. Nor can they have one that is inside
   * another, or has it inside: its cards would come twice. */
  const names = computed(() =>
    (known.value?.names ?? []).filter((one) => {
      const same = decks.value.find((deck) => deck.name === one);
      if (same) return same.status === 'blocked' && same.problems.blocked === 'fsrs';
      return !here.value.some((deck) => isSameTree(one, deck.name));
    }),
  );
  /** The one they review most, or the only one there is. */
  const main = computed(() => {
    const most = names.value.length === 1 ? names.value[0] : known.value?.main;
    return names.value.find((one) => one === most);
  });
  const offers = computed(() =>
    [...names.value]
      .sort((a, b) => Number(b === main.value) - Number(a === main.value))
      .map((name) => {
        const inside = names.value.filter((one) => one.startsWith(`${name}::`)).length;
        const isMost = name === main.value && names.value.length > 1;
        const about = [isMost && t('ankiDeck.most'), inside > 0 && t('ankiDeck.withInside', { count: inside }, inside)];
        return { name, about: about.filter(Boolean).join(' · ') };
      }),
  );

  const step = computed(() => {
    if ((failed.value && !known.value) || (isUnheard.value && !addon.known.value)) return 'failed';
    if (!known.value || !addon.known.value) return 'loading';
    if (!isLinked.value) return 'connect';
    if (known.value.names.length === 0) return 'reading';
    if (here.value.length >= MAX_ANKI_DECKS) return 'full';
    return names.value.length === 0 ? 'none' : 'choose';
  });

  return {
    addon,
    step,
    main,
    offers,
    askAgain,
    /** How many more they can have. */
    room: computed(() => MAX_ANKI_DECKS - here.value.length),
  };
}
