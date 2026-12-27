// The site's data is not for the community card templates, which run on the host next to it.
import { setResponseHeader, setResponseStatus } from 'h3';
import { comesFromACard } from '~~/server/utils/cardHostGuard';

export default defineEventHandler((event) => {
  if (!comesFromACard(event, useRuntimeConfig(event).public.cardOrigin)) return;
  setResponseStatus(event, 403);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  return '';
});
