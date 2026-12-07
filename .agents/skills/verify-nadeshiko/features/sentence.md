# Sentence permalink

Readers open a sentence and see Japanese, a translation, the title, and an image.

The spec is `frontend/e2e/specs/sentence.spec.ts`. It finds an id from a real `彼女` search, then opens `/sentence/<id>`. Finish the backend launch and the HTTP fixture check first. Before the browser run, the chosen segment's image URL has to return an image. A search hit does not prove the asset.

```sh
scripts/verify-anonymous-playwright.sh e2e/specs/sentence.spec.ts "$VERIFY_EVIDENCE" sentence
```

Require the card, non-empty Japanese, the English badge, media info, the search input, and an image with non-zero natural width. For a permalink change, the card id has to equal the URL id. The legacy `/s/:id` route still needs the backend. A placeholder image URL is not enough.
