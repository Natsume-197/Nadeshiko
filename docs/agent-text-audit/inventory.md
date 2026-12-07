# Agent-text inventory

Counted before any edit on `2e2f4a95` (main). There is no root `AGENTS.md`, no `CLAUDE.md`, and no `.cursor/rules` or `.cursor/skills`. The always-on roots are the human `README.md`, `CONTRIBUTING.md`, and `DEPLOYMENT.md`. Skills load on demand.

| | files | bytes |
| --- | ---: | ---: |
| Before | 29 | 218181 |
| After (same corpus) | 21 | 130472 |
| Removed | 8 | 87709 |

The eight removed files are the PostHog Nuxt onboarding skill (`frontend/.claude`, 54438 bytes). The other 33171 bytes are prose deleted from files that remain. `eval/agent-text/` is new harness, not part of this corpus.

Classes: (a) restates code, types, package scripts, or an existing lint; (b) mechanically enforceable, then the prose goes; (c) judgment, kept only when it is short or it is an operational guardrail. Open PRs #717–#721 already add checks for `instanceof` API errors, `process.env` at call sites, a value import of supertest, `Number(req.query|params|body)`, and fake timers without a restore. This pass does not add those checks and does not restate them.

| file | bytes | claim | class | action |
| --- | ---: | --- | --- | --- |
| `frontend/.claude/skills/integration-nuxt-4/**` (8 files) | 54438 | PostHog Nuxt onboarding: install, identify, capture, reverse-proxy. The integration shipped in `486c27c3`. | (a) | Delete the tree. Do not lint "never hardcode `phc_`": the public client key is in the client bundle on purpose. |
| `.agents/skills/verify-nadeshiko/SKILL.md` | 13827 | A dated 2026-10 execution log of one verification session. | (a) | Delete. After: 6135 bytes. |
| `.agents/skills/verify-nadeshiko/SKILL.md` | 13827 | Anonymous Playwright must not inherit `E2E_USER_PASSWORD` (non-empty triggers account teardown), `E2E_SMOKE` (drops `about.spec.ts`), a non-loopback `E2E_BASE_URL`, or a bypass secret. | (b) | `scripts/check-anonymous-verify-env.mjs`, forced by `scripts/verify-anonymous-playwright.sh`. Teardown behavior is unchanged: CI sets the password and expects cleanup. |
| `.agents/skills/verify-nadeshiko/SKILL.md` | 13827 | `/up` and backend health must send `no-store`, and HTTP 200 with Elasticsearch down is not a pass. | (b) | `scripts/verify-health.mjs`. |
| `.agents/skills/verify-nadeshiko/SKILL.md` | 13827 | A media detail and a search body must match the declared fixture; an empty search 200 is a blocker. | (b) | `scripts/verify-http.mjs`, `scripts/verify-http.sh`. |
| `.agents/skills/verify-nadeshiko/SKILL.md` | 13827 | `ENVIRONMENT=local` must bind `127.0.0.1`. `development` and `production` stay on Node's wildcard listen. `HOST` is not read. | (b) | `backend/config/listenHost.ts`, `backend/tests/config/listenHost.test.ts`, `scripts/check-local-listen.mjs`. Proof: `backend/main.ts` at `2e2f4a95` fails the check. |
| `.agents/skills/verify-nadeshiko/SKILL.md` | 13827 | Do not print credentials, overwrite `.env`, kill a server this run did not start, run `test:setup` to satisfy a recipe, or attach secrets to the evidence directory. Launch with `flock` and `env -i`. | (c) | Keep, in the launch and cleanup sections. |
| `.agents/skills/verify-nadeshiko/features/http.md` | 10739 | `SKIP_DB_PREFLIGHT` on a full `vitest` / `npm test` / `test:coverage` with no explicit `*.test.ts` path skips the Postgres check for the whole suite. | (b) | `scripts/check-skip-db-preflight.mjs` scans package scripts, workflows, and shell scripts. |
| `.agents/skills/verify-nadeshiko/features/http.md` | 10739 | Query tests must not value-import `CONSTANT_CASE` names from production modules. Expectations are literals, as in `0.35` and `1.15`. | (b) | `scripts/check-query-expectation-imports.mjs`. |
| `.agents/skills/verify-nadeshiko/features/http.md` | 10739 | `SegmentDocument.test.ts` deletes the Elasticsearch index and truncates search tables. A user API key is not a service-key proxy. `curl --fail-with-body` exits nonzero on an expected 4xx. Preflight loads `.env.test` then `.env`. | (c) | Keep, shortened. After: 2648 bytes. |
| `.agents/skills/verify-nadeshiko/features/{about,search,media,sentence,README}.md` | 11882 | Repeated route-driving steps. | (a) | Point at `verify-anonymous-playwright.sh` and `verify-http.sh`. Page-specific judgment stays. After: 4635 bytes combined. |
| `frontend/package.json` `test:e2e:dev` and `frontend/scripts/run-e2e.sh` `staging\|dev` | — | `dev` was an alias that fetched staging and could run against `https://stg.nadeshiko.co`. | (b) | Delete the alias. `scripts/check-e2e-dev-alias.mjs` fails if it returns. |
| `backend/tests/services/search/segmentDocument/AGENTS.md` | 1610 | Build the search through `buildSearchMust`; a weighting test owns the whole `function_score`; each bypass fixture needs a negative; a sort case must change order when the mode is ignored; compare query values, not object identity, unless a caller requires identity. | (c) | Keep, shortened. After: 928 bytes. The constant-import rule moved to the check above. |
| `backend/docs/search-difficulty.md` | 10437 | The ranking steps, copied from `difficulty.ts`. | (a) | Delete. The numbers live in `difficulty.ts` and `difficulty.test.ts`. After: 2672 bytes. |
| `backend/docs/search-difficulty.md` | 10437 | Names and unknowns are capped at rank 5000 because of the 2026-11-13 staging sample. Grammar labels lost a 40-pair blind test 3/8. Vocabulary beat shortest-first 8/13. A change has to reseed `WordFrequency` and reindex; missing quality sorts as a fragment until the alias swap. | (c) | Keep. |
| `backend/docs/agent-moderation-rollout.md` | 8952 | The 2026-08-07 staging checklist, presented as a current sign-off. | (a) | Replace with a cutover note. After: 8392 bytes. |
| `backend/docs/agent-moderation-rollout.md` | 8952 | Report routes can 500 during deploy while an old container still maps `Report.audit_run_id`. Search and media are not on that path. Bulk-update limits, subscriber behavior, and service-key minting stay as written. | (c) | Keep. |
| `CONTRIBUTING.md` | 14166 | A table of measured coverage percentages. | (a) | Replace with a pointer to each `vitest.config.ts` and `scripts/coverageThresholds.mjs`. After: 13132 bytes. The command index stays; it is the human map of the package scripts. |
| `CONTRIBUTING.md` | 14166 | Prerequisites, setup, Elasticsearch image, API change, SDK publish, changelog, issue reports. | (c) | Keep. |
| `DEPLOYMENT.md` | 61674 | Staging and production promotion, hotfix and emergency release, Discord slash commands, the hard-failing secret, migrations, service keys, health checks, logs, Elasticsearch recovery, Postgres password file and backups, SES, Cloudflare locale redirect and asset archive, manual deploys, sitemaps. | (c) | Keep unchanged. These are deploy and recovery procedures. |
| `backend/docs/elasticsearch-9-blue-green.md` | 4449 | Why the app cannot ship before the cluster move, memory, sequence, rollback, and the two-index consolidation. | (c) | Keep unchanged. |
| `backend/docs/corpus-audit-apply.md` | 13272 | Dry run, preventive batches, apply, roll back visibility, and verification for corpus audit proposals. | (c) | Keep unchanged. |
| `backend/docs/bruno/README.md` | 1133 | Bruno collection setup and the two authentication modes. | (c) | Keep unchanged. |
| `.agents/skills/principle-*/SKILL.md` (3 files) | 5040 | Subtract before adding, prove behavior, test the observable result. | (c) | Keep unchanged. Already short, and `disable-model-invocation` is set. |
| `.agents/skills/README.md` | 1485 | Index of the cleanup skills. | (c) | Keep unchanged. |
| `.agents/skills/PSTACK-LICENSE` | 1067 | License of the vendored principle skills. | (c) | Keep unchanged. |
| `README.md` | 4010 | What the project is and where to start. | (c) | Keep unchanged. |
