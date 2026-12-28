/** Signing out takes what a page of the study area shows away, and only its start has something for a visitor. */
export function useLeaveOnSignOut() {
  const account = userStore();
  const router = useRouter();
  const localePath = useLocalePath();
  watch(
    () => account.isLoggedIn,
    (loggedIn) => {
      if (!loggedIn) void router.replace(localePath('/study'));
    },
  );
}
