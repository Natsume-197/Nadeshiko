import { workOut } from '~/utils/studyAhead/day';

/** Works out the days to come away from the page, which goes on answering meanwhile. */
addEventListener('message', ({ data }: MessageEvent<string>) => postMessage(workOut(data)));
