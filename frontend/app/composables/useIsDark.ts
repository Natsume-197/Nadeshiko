/** Whether the site shows dark right now, "same as the device" included. */
export function useIsDark() {
  const { attribute } = useThemePreference();
  const system = ref(true);
  let query: MediaQueryList | null = null;
  const follow = () => {
    system.value = query?.matches ?? true;
  };
  onMounted(() => {
    query = window.matchMedia('(prefers-color-scheme: dark)');
    follow();
    query.addEventListener('change', follow);
  });
  onBeforeUnmount(() => query?.removeEventListener('change', follow));
  return computed(() => (attribute.value === 'system' ? system.value : attribute.value !== 'light'));
}
