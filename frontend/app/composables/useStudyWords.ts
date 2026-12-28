import type { SearchResult } from '~/types/search';
import { handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { highlightRanges } from '~/utils/tokenEnrichment';
import { studyApi, type NewStudyWord, type StudyOrigin } from '~/utils/study';
import type { WordChoice } from '~/utils/wordMenu';
import type { WordStateInfo } from './useVocabulary';

type NamedWord = NewStudyWord & { headword: string };

/** The sentence whose words the reader is choosing from, and the stretch of it that is the word they searched. */
export interface StudyPickSentence {
  publicId: string;
  text: string;
  /** Character ranges of the match. */
  matches: Array<{ b: number; e: number }>;
}

/** The sentence being chosen from; its dialog is in the layout. */
export const useStudyPicking = () => useState<StudyPickSentence | null>('nd-study-picking', () => null);

/** Putting words in the reader's reviews from anywhere on the site, and taking them out again. */
export function useStudyWords() {
  const { t } = useI18n();
  const user = userStore();
  const router = useRouter();
  const localePath = useLocalePath();
  const { openLoginModal } = useLoginModal();
  const { markWord, markWordsBulk, refreshWords } = useVocabulary();
  const picking = useStudyPicking();
  const offer = useActionToast();

  /** Whether the reader can study; signed out, it asks them to sign in. */
  function signedIn(): boolean {
    if (user.isLoggedIn) return true;
    openLoginModal('study');
    return false;
  }

  /** Puts words in the reviews, in a deck or in the one that the last ones went to. What the reader had said of them, that
   * they knew them or did not want them, goes. */
  async function study(words: NamedWord[], from: StudyOrigin, into?: number): Promise<boolean> {
    if (words.length === 0 || !signedIn()) return false;
    try {
      const { cards, paused, marks, deck } = await studyApi.add(
        words.map(({ wordId, reading, segment }) => ({ wordId, reading, segment })),
        from,
        Number(user.userId),
        { deck: into, name: t('study.decks.firstName') },
      );
      const added = cards.filter((card) => card.added);
      posthog.capture('study_words_added', { from, count: added.length });
      const name = { count: words.length, word: words[0]?.headword ?? '', deck: deck.name };
      if (added.length === 0) offer(t('study.add.already', name, words.length));
      else {
        offer(t('study.add.added', name, words.length), t('study.review.undo'), () => takeBack(added, paused, marks));
      }
      await refreshWords(cards.map((card) => card.wordId));
      return true;
    } catch (error) {
      handleApiError('study:add-failed', error);
      return false;
    }
  }

  async function act(
    action: 'remove' | 'restore' | 'suspend' | 'resume',
    cards: Array<{ wordId: number; key: string }>,
  ): Promise<boolean> {
    try {
      await studyApi.act(
        action,
        cards.map(({ key }) => key),
        Number(user.userId),
      );
      await refreshWords(cards.map(({ wordId }) => wordId));
      return true;
    } catch (error) {
      handleApiError('study:action-failed', error);
      return false;
    }
  }

  /** Leaves these words as they were before they were added: out, paused the ones that were, and with what the reader had
   * said of them. */
  async function takeBack(
    added: Array<{ wordId: number; key: string }>,
    paused: string[],
    marks: Array<{ wordId: number; state: 'known' | 'ignored' }>,
  ): Promise<void> {
    const back = {
      remove: added.filter((card) => !paused.includes(card.key)),
      suspend: added.filter((card) => paused.includes(card.key)),
    };
    for (const action of ['remove', 'suspend'] as const) {
      if (back[action].length > 0) await act(action, back[action]);
    }
    for (const state of ['known', 'ignored'] as const) {
      const words = marks.filter((mark) => mark.state === state).map((mark) => mark.wordId);
      if (words.length > 0) await markWordsBulk(words, state, 'study');
    }
  }

  async function stopStudying({ wordId, headword }: NamedWord, key: string): Promise<void> {
    if (!(await act('remove', [{ wordId, key }]))) return;
    offer(t('study.add.removed', { word: headword }), t('study.review.undo'), () => act('restore', [{ wordId, key }]));
  }

  /** Takes a paused word back. */
  async function resumeStudying({ wordId, headword }: NamedWord, key: string): Promise<void> {
    if (!(await act('resume', [{ wordId, key }]))) return;
    offer(t('study.add.resumed', { word: headword }), t('study.review.undo'), () => act('suspend', [{ wordId, key }]));
  }

  const MARKS = { know: 'known', ignore: 'ignored', dontKnow: 'unknown', dontIgnore: 'unknown' } as const;

  /** Does what the reader chose in the menu of a word, which stands as `info` says. */
  async function choose(
    choice: WordChoice,
    word: NamedWord,
    info: Pick<WordStateInfo, 'card'> | undefined,
    where: string,
  ): Promise<void> {
    if (!signedIn()) return;
    if (choice === 'study') await study([word], word.segment ? 'scene' : 'word');
    else if (choice === 'studyAgain') await resumeStudying(word, info?.card ?? '');
    // Without a card, a mark is what says that they study it.
    else if (choice === 'stop' && info?.card) await stopStudying(word, info.card);
    else await markWord(word.wordId, choice === 'stop' ? null : MARKS[choice], where);
  }

  /** Lets the reader choose which words of a sentence to study. */
  function pickFrom(result: SearchResult) {
    if (!signedIn()) return;
    const { publicId, textJa } = result.segment;
    const matches =
      textJa.matchSpans?.map(({ b, e }) => ({ b, e })) ??
      highlightRanges(textJa.highlight ?? '').map(({ start, end }) => ({ b: start, e: end }));
    picking.value = { publicId, text: textJa.content, matches };
  }

  /** Says they watched an episode, and offers to go over their words in it. */
  async function watchEpisode(episode: { media: string; episode: number }): Promise<boolean> {
    if (!signedIn()) return false;
    try {
      const { id, heard } = await studyApi.watched(episode, Number(user.userId));
      if (heard === 0) offer(t('study.watched.did'));
      else {
        offer(t('study.watched.did'), t('study.watched.goOver'), () =>
          router.push(`${localePath('/study/review')}?heard=${id}`),
        );
      }
      return true;
    } catch (error) {
      handleApiError('study:watched-failed', error);
      return false;
    }
  }

  /** Gives a word of theirs a second card, by ear. Says how it went. */
  async function practiseByEar(key: string, word: string): Promise<string> {
    const { key: made, added } = await studyApi.byEar(key, Number(user.userId));
    if (made === null) return t('study.listening.none', { word });
    if (added) posthog.capture('study_card_action', { action: 'by_ear' });
    return t(added ? 'study.listening.added' : 'study.listening.already', { word });
  }

  return {
    signedIn,
    study,
    choose,
    pickFrom,
    watchEpisode,
    practiseByEar,
  };
}
