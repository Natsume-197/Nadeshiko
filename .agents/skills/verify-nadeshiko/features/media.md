# Media catalog

Readers browse titles, filter the catalog, and open a title.

The spec is `frontend/e2e/specs/media.spec.ts`. It needs a local backend with media rows, including anime, and that title's search dependencies. Finish the backend launch and the HTTP fixture check first.

```sh
scripts/verify-anonymous-playwright.sh e2e/specs/media.spec.ts "$VERIFY_EVIDENCE" media
```

Require populated `media-card-title` text, a title click that lands on `/media/<slug>`, a name filter that keeps results, category selection, and the grid or list view. An empty database is not a pass.
