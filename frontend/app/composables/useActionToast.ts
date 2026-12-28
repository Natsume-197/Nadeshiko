import { POSITION, useToast } from 'vue-toastification';
import ActionToast from '~/components/common/ActionToast.vue';

/** Says in a quiet line what has been done, and can offer what follows it, such as taking it back. `ms`: how long it stays.
 * Returns how to take it away before. */
export function useActionToast() {
  return (message: string, action?: string, run?: () => unknown, ms = action ? 6_000 : 3_000): (() => void) => {
    const toaster = useToast();
    const id = toaster.success(
      {
        component: ActionToast,
        props: { message, action },
        listeners: {
          action: () => {
            toaster.dismiss(id);
            void run?.();
          },
        },
      },
      {
        position: POSITION.BOTTOM_CENTER,
        timeout: ms,
        closeOnClick: !action,
        closeButton: false,
        hideProgressBar: true,
        icon: false,
        toastClassName: 'nd-toast-quiet',
      },
    );
    return () => toaster.dismiss(id);
  };
}
