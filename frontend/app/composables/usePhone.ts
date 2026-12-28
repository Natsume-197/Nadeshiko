import { useMediaQuery } from '@vueuse/core';

/** Whether the screen is one of a phone, or as narrow. False until the page is here, for the server does not know it. */
export const usePhone = () => useMediaQuery('(max-width: 640px)');
