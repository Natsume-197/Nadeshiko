/** The pages of the study area that have nothing for a visitor. */
export default defineNuxtRouteMiddleware(() => {
  if (!userStore().isLoggedIn) return navigateTo(useLocalePath()('/study'), { replace: true });
});
