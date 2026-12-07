# Sorting by difficulty

Search orders sentences by `DIFFICULTY_ASC` and `DIFFICULTY_DESC` (#542). It is free for everyone. Readers were using "shortest first" as a stand-in for easy. Difficulty orders by how rare a sentence's words are and how far its conjugations stretch, so a short line of rare words or long conjugations is not treated as easy.

It does not measure speaking speed or which words a particular reader knows. The sort-menu tooltip says so.

The scoring rule lives in `app/services/search/segmentDocument/difficulty.ts`. `backend/tests/services/search/segmentDocument/difficulty.test.ts` locks which tokens count, how a rank becomes a tier, the rank-5,000 cap, the grammar term, fragment detection, and `sentenceQuality`. Do not copy those numbers into another module. The sort's missing-value sentinels live next to the sort in `SegmentQuery.ts` (`DIFFICULTY_MISSING_ASC` is an explicit number because Elasticsearch `_last` does not fit a JSON cursor).

## Why the caps look like this

Unknown words and listed proper names count as rank 5,000, not as the rarest rank. On a 50,000-segment staging sample (2026-11-13) most unknowns were character names, and counting them as rarest filled "hardest first" with name-heavy lines. Expressions (連語) are capped the same way because the frequency list splits them and ranks the whole expression as rarer than its parts.

An earlier grammar term graded inflection labels and let them compete with words. In a blind test of 40 pairs it agreed with the reader less often than vocabulary alone (3 of 8 decided pairs), so grammar is a small conjugation-length term that only orders sentences inside the group their hardest word sets.

Against "shortest first", the vocabulary order agreed on 8 of 13 decided pairs in that blind test (7 were "about the same"). That is the direction we want, on too few pairs to be conclusive.

## Operations

Reseeding `WordFrequency` requires a full reindex. Difficulty is computed when a segment is indexed. Run `scripts/seed-word-frequency.ts`, then `npm run es:reindex`. A long-running server reloads the list at most once an hour, and only for segments it indexes afterwards. The seed refuses a short download and replaces the table in one transaction.

`difficulty` and `quality` are added to a live index at boot, but documents stay unscored until they are indexed again. Until the reindex alias swaps, a missing `quality` sorts as a fragment, so one-word lines sit near the top of "easiest first". Reindex right after deploying a change to this scoring.

When `WordFrequency` is empty, segments are indexed with no difficulty rather than every word counting as unknown.
