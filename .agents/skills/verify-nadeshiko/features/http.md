# Local HTTP compatibility

API clients read media and search on the backend. Anonymous pages reach the same routes through Nuxt's SERVICE-key proxy. Check both when a change affects them.

Sub-features: authentication and `READ_MEDIA` (`http-auth`), the declared media fixture (`http-media`), declared segment ids and order (`http-search`), and methods, statuses, and bodies (`http-contract`).

Declare the media id, slug, names, segment id, and Japanese text from the fixture before you send anything. Do not derive the expected value from the response. Authentication can update last-seen metadata. Do not use a USER key as the proxy key; it also spends quota.

```sh
export VERIFY_API_KEY=...   # existing SERVICE key, not printed
export VERIFY_MEDIA_PUBLIC_ID=...
export VERIFY_EXPECT_SEGMENT_ID=...
export VERIFY_EXPECT_TEXT_JA=...
export VERIFY_EVIDENCE=/absolute/path
scripts/verify-http.sh
```

The script only calls `127.0.0.1:5000`. `scripts/verify-http.mjs` fails an empty search body and a public id or `textJa.content` that differs from what you declared. Repeat the same requests through `http://127.0.0.1:4173` with no Authorization header after Nuxt is launched with that SERVICE key (`frontend/server/utils/backendProxy.ts`). For a sentence change, also `GET /v1/media/segments/:segmentPublicId` and check the translation and the image. Do not send the key on asset requests.

`curl --fail-with-body` exits nonzero on an expected 4xx. Record that status instead of treating it as infrastructure.

DB-free suites, from `backend/`, with an explicit path:

```sh
SKIP_DB_PREFLIGHT=1 npx --no-install vitest run \
  tests/controllers/searchController.test.ts \
  tests/controllers/searchFilters.test.ts \
  tests/routes/tokenSchemaAgreement.test.ts
```

`scripts/check-skip-db-preflight.mjs` rejects the same variable on a full suite. Those three files mock search or check schemas. They do not prove credentials or Elasticsearch.

`tests/controllers/mediaController.test.ts` and `segmentController.test.ts` need the disposable test database. They inject auth and disable rate limits. `tests/services/search/SegmentDocument.test.ts` deletes documents in the target index and truncates Segment, Episode, and Media (`backend/tests/helpers/searchSetup.ts`). Never point it at the browser fixtures. Preflight loads `.env.test` with overrides, then fills gaps from `.env`. Do not edit those files and do not run `test:setup` to make the recipe pass. A skipped Elasticsearch group is not a pass. Root `npm run test` includes Discord and is not this recipe.

Logs can contain response bodies. Keep tracing off while the key is in the shell.
