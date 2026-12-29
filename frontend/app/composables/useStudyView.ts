/** How wide the card of a review is. */
export const CARD_WIDTHS = ['narrow', 'normal', 'wide', 'full'] as const;
export type CardWidth = (typeof CARD_WIDTHS)[number];

export interface StudyView {
  width: CardWidth;
  /** Less room between things, so that a whole card fits on a small screen. */
  compact: boolean;
  /** Each button says which key presses it. */
  keys: boolean;
}

const VIEW_KEY = 'nd-study-view';
const USUAL: StudyView = { width: 'normal', compact: false, keys: true };

function savedView(): StudyView {
  try {
    const { width, compact, keys } = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as Partial<StudyView>;
    return {
      width: CARD_WIDTHS.find((one) => one === width) ?? USUAL.width,
      compact: compact === true,
      keys: keys !== false,
    };
  } catch {
    return USUAL;
  }
}

/** How a review looks on this device, whatever cards it has. It is not in the account: a phone and a large screen want
 * different things. */
export function useStudyView() {
  const view = useState<StudyView>('nd-study-view', () => USUAL);
  // The server does not know it: a page that comes from there starts with the usual one.
  onMounted(() => {
    view.value = savedView();
  });

  const part = <K extends keyof StudyView>(key: K) =>
    computed({
      get: () => view.value[key],
      set: (value: StudyView[K]) => {
        view.value = { ...view.value, [key]: value };
        try {
          localStorage.setItem(VIEW_KEY, JSON.stringify(view.value));
        } catch {
          // Without storage it lasts as long as the page.
        }
      },
    });

  return { width: part('width'), compact: part('compact'), keys: part('keys') };
}
