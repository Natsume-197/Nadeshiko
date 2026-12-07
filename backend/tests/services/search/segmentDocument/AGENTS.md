# Query-construction tests

These files build Elasticsearch DSL directly: `SegmentQuery*.test.ts`, `filterRegistry.test.ts`, and `queryNegation.test.ts`.

`scripts/check-query-expectation-imports.mjs` rejects an imported `CONSTANT_CASE` production value here. Write the clause you expect as a literal. `scripts/check-skip-db-preflight.mjs` rejects `SKIP_DB_PREFLIGHT` on a full-suite command; pass an explicit test path.

Composition still goes through `buildSearchMust`. A direct call to the multilingual builder does not notice a dropped exclusion. Weighting tests own the whole `function_score` clause. Media filters go through `buildCommonFilters`; do not export an internal builder only so a test can call it. Each bypass fixture needs a negative the other guards cannot hide. A sort case has to change order when the requested mode is ignored. Compare query values, not object identity, unless a caller requires identity.
