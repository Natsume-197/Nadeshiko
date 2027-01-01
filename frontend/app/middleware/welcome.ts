import { WELCOME_IS_OPEN } from '~/utils/welcome';

/** While the welcome is off, its address leads home. In development it opens, to work on it. */
export default defineNuxtRouteMiddleware(() => {
  if (!WELCOME_IS_OPEN && !import.meta.dev) return navigateTo(useLocalePath()('/'), { replace: true });
});
