import { reportError } from '~/utils/reportError';
import { takeOpened, wantsNotices } from '~/utils/roundNotices';
import { roundsApi, viewRounds } from '~/utils/studyRounds';
import { useToastInfo } from '~/utils/toast';

const LOOK_MS = 15_000;

/** Says that a round of the day has opened, on whatever page the reader has open: in the page while they look at it, and
 * with a notice of the browser, if they want them, while they are at something else. */
export default defineNuxtPlugin({
  name: 'study-rounds',
  setup(nuxtApp) {
    const router = useRouter();
    const account = userStore();
    const isReviewing = () => /\/study\/review\/?$/.test(router.currentRoute.value.path);

    async function look(): Promise<void> {
      if (!account.isLoggedIn || !takeOpened(Number(account.userId))) return;
      const state = await roundsApi.state();
      const view = state.rounds && viewRounds({ ...state, rounds: state.rounds }, state.now);
      if (view?.status !== 'open') return;
      const { t } = nuxtApp.$i18n;
      const title = t('study.rounds.opened', { number: view.index + 1, of: view.rounds.length });
      const about = t('study.rounds.waiting', { count: view.cards - view.done }, view.cards - view.done);
      if (document.visibilityState === 'visible') {
        // The review says it by itself.
        if (!isReviewing()) nuxtApp.runWithContext(() => useToastInfo(`${title}. ${about}`));
        return;
      }
      if (!wantsNotices()) return;
      const review = await nuxtApp.runWithContext(() => useLocalePath()('/study/review'));
      const notice = new Notification(title, { body: about, tag: 'nd-study-round', icon: '/logo-38d6e06a.webp' });
      notice.onclick = () => {
        window.focus();
        notice.close();
        if (!isReviewing()) void router.push(review);
      };
    }

    nuxtApp.hook('app:mounted', () => {
      setInterval(() => void look().catch((error) => reportError('study:round-notice-failed', error)), LOOK_MS);
    });
  },
});
