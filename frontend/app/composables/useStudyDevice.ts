/** What this device has for a review: room for a card wider than the narrowest, a screen for the finger, something in it
 * that buzzes, and a keyboard. Nothing tells of the last one but a mouse. False until the page is here, for the server does
 * not know. */
export function useStudyDevice() {
  const isRoomy = ref(false);
  const isTouch = ref(false);
  const canVibrate = ref(false);
  const hasKeys = ref(false);
  onMounted(() => {
    const has = (pointer: 'coarse' | 'fine') => window.matchMedia(`(any-pointer: ${pointer})`).matches;
    isRoomy.value = window.matchMedia('(min-width: 641px)').matches;
    isTouch.value = has('coarse');
    canVibrate.value = isTouch.value && 'vibrate' in navigator;
    hasKeys.value = has('fine');
  });
  return { isRoomy, isTouch, canVibrate, hasKeys };
}
