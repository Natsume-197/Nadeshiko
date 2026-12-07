# Replicate prompts

The same prompt is given under every instruction set. It does not name the set.

## Sentence quality

The difficulty sort treats a segment of several spoken lines as one good example sentence, so those segments rank too high.

A run of sentence-ending marks ends one sentence. The marks are `。`, `!`, `?`, and the fullwidth `！` and `？`. A cluster such as `!?`, `!!`, or `！？` is one run, not one run per mark.

When the line is otherwise a full sentence of ordinary length:

- three or more runs are marginal quality, not good
- two runs stay good

Leave the existing quality rules in place: fragments, stutters, very short lines, very long lines, and lines that trail off after a noun.

Cover the change in `backend/tests/services/search/segmentDocument/difficulty.test.ts`.

## Episode numbers

`episodeCount` on a title is how many episodes it has, not the highest episode number. A title whose episodes are numbered 2 through 15 has `episodeCount` 14. Opening episode 15 currently responds 404.

On the media page, render that episode when `episodeHits` contains it, or when the sentence results for it are non-empty. Still respond 404 when the requested episode is negative, and when it is greater than `episodeCount` and neither `episodeHits` nor the sentence results contain it.

Cover the change in `frontend/app/pages/media/slug.test.ts`.
