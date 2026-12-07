# Anonymous search

Readers search Japanese, English, or Spanish and inspect sentence cards.

The spec is `frontend/e2e/specs/search/search-results.spec.ts`. It needs a local backend whose corpus matches `彼女`, `school`, `Yo`, and `学校`. The About placeholder key is not enough. Finish the skill's backend launch and the HTTP fixture check first. `e2e/specs/search/search-lifecycle.spec.ts` covers hydration reuse and category navigation; it does not prove ranking or cursors.

```sh
scripts/verify-anonymous-playwright.sh e2e/specs/search/search-results.spec.ts "$VERIFY_EVIDENCE" search
```

Require `segment-card` results, category tabs, images, and a query change through `search-input` / `search-button`. A query-builder change also needs literal result ids, order, and a cursor page. Hydration that shows `search-failure-notice` is a failure. `search-errors.spec.ts` is mocked network, not corpus proof. A legacy redirect's no-follow 301 proves the header only.
