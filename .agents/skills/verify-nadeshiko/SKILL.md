---
name: verify-nadeshiko
description: Verify Nadeshiko locally through real Nuxt pages, local HTTP endpoints, and the existing Playwright/Vitest harnesses. Use after refactors, for HTTP compatibility checks, or to capture user-path evidence. Excludes Discord and remote load tests.
---

# Verify Nadeshiko

Read [the feature map](features/README.md) and run the recipe for the surface you changed. Preserve existing behavior. This skill uses the repo's Playwright and Vitest harnesses.

A past local pass is not evidence for the current checkout. Record the SHA, the commands, pass/fail/skip counts, and the absolute evidence directory in the handoff.

## What the scripts enforce

- `scripts/verify-anonymous-playwright.sh <e2e/specs/file.spec.ts> <absolute-evidence-dir> <name>` forces `E2E_BASE_URL=http://127.0.0.1:4173` and clears `E2E_USER_PASSWORD`, `E2E_SMOKE`, and both bypass secrets, then runs that one spec. `scripts/check-anonymous-verify-env.mjs` is the check. `frontend/e2e/global-teardown.ts` deletes e2e account data when the password is set.
- `scripts/check-e2e-dev-alias.mjs` rejects a `test:e2e:dev` script. Local is `npm run test:e2e:local --workspace frontend`. Staging is `test:e2e:staging`. There is no `dev` target.
- `scripts/verify-health.mjs` is the `/up` doctor. Backend HTTP 200 with `elasticsearch: "down"` fails. Frontend `/up` is liveness only.
- `scripts/verify-http.sh` curls `127.0.0.1:5000` and `scripts/verify-http.mjs` compares the bodies to ids and text you declared beforehand. An empty 200 fails.
- `scripts/check-skip-db-preflight.mjs` rejects `SKIP_DB_PREFLIGHT` on a full suite. DB-free files still take an explicit path.
- `backend/config/listenHost.ts` binds `ENVIRONMENT=local` to `127.0.0.1`. Development and production stay on the wildcard bind. Do not point this recipe at them, and do not change firewall rules from this skill.

## Launch

Work from the repository root with dependencies installed and Node 26.13 or later (`package.json` `engines`). Do not print credentials or overwrite `.env`.

Refuse a busy port 4173 or a second Nuxt dev server in this checkout. Different ports still share `frontend/.nuxt`. Do not stop a server you did not start, and do not kill by name.

```sh
ss -ltnp 'sport = :4173'
VERIFY_EVIDENCE=$(mktemp -d /tmp/nadeshiko-verify.XXXXXX)
```

Carry that absolute path into every later command. Shell exports do not survive a fresh tool shell.

```sh
cd frontend
NUXT_PUBLIC_ENVIRONMENT=local \
NUXT_BACKEND_INTERNAL_URL=http://127.0.0.1:5000 \
NUXT_NADESHIKO_API_KEY=verify-local-placeholder \
NUXT_RATE_LIMIT_BYPASS_SECRET= \
NUXT_HOST=127.0.0.1 NUXT_PORT=4173 \
NUXT_RELEASE_SHA=$(git rev-parse HEAD) \
npx --no-install nuxt dev --host 127.0.0.1 --port 4173 \
  > "$VERIFY_EVIDENCE/nuxt.log" 2>&1
```

The placeholder key is enough for About only. For corpus checks, use the existing local SERVICE key as `NUXT_NADESHIKO_API_KEY` in that shell. Do not put the key in a recorded command. Do not use root `npm run dev`, portless, or `dev:ports` for this recipe.

### Local backend

Read [contributor setup](../../../CONTRIBUTING.md#getting-started) for prerequisites. Setup starts Docker, migrates, and seeds. `npm run test:setup --workspace backend` drops tables and resets Elasticsearch. Do not run it to satisfy a recipe, and do not bootstrap shared data.

Before starting a backend you need a disposable Postgres and Elasticsearch, a migrated schema, representative media, and an existing SERVICE key with `READ_MEDIA`. Declare the fixture's media id and the literal segment text before you look at responses.

Boot is not read-only. Workers create queues and may process existing jobs (`backend/config/initializers/workers.ts`). `RUN_MIGRATIONS_ON_BOOT=false` does not disable workers. Review `backend/.env` without printing it: boot loads `.env` as a fallback even with `--env-file`.

```sh
VERIFY_BACKEND_LOCK="/tmp/nadeshiko-backend-$(printf '%s' "$(pwd -P)" | sha256sum | cut -c1-16).lock"
cd backend
flock -n "$VERIFY_BACKEND_LOCK" \
  env -i PATH="$PATH" HOME="$HOME" \
    ENVIRONMENT=local PORT=5000 BASE_URL=http://127.0.0.1:5000 \
    RELEASE_SHA="$(git rev-parse HEAD)" \
    RUN_MIGRATIONS_ON_BOOT=false LIFECYCLE_EMAILS_ENABLED=false \
    POSTHOG_API_KEY= OTEL_EXPORTER_OTLP_ENDPOINT= \
    POSTGRES_ADMIN_PASSWORD= ELASTICSEARCH_ADMIN_PASSWORD= \
    node --env-file="$VERIFY_BACKEND_ENV" --import tsx main.ts \
    > "$VERIFY_EVIDENCE/backend.log" 2>&1
```

Require `flock` and `sha256sum`. Refuse a held lock. `ENVIRONMENT=local` binds `127.0.0.1` via `listenHost`.

## Doctor

Save the `/up` status, headers, and body as JSON and run `node scripts/verify-health.mjs <file> frontend|backend <sha>`. Check the listener pid against the process you started. No listener means the process failed; read that run's log. Do not use `frontend/scripts/verify-runtime.mjs` on a dev server.

For corpus or browser recipes, the backend doctor has to pass, then [the HTTP fixture check](features/http.md). Do not drive search, media, or sentence until the declared ids match.

## Drive

Run `scripts/verify-anonymous-playwright.sh` with the spec from the feature map. The Playwright config does not launch the app. Controller tests do not prove authentication, routing, or Elasticsearch.

## Evidence and cleanup

Keep the launch command, exit codes, health JSON, listener identity, logs, and traces in the evidence directory. Inspect the trace. A file count is not a pass. `/up` and a search-failure notice do not prove search. For a mutation, check the persisted effect on the disposable fixture only.

Stop only the process this run started, including its children. Do not kill by name, stop Docker, or take down another port. Confirm 4173 and, if you started it, 5000 are free. Leave the backend lock file alone. Do not delete evidence, caches, or databases as cleanup.

Do not attach credentials, session cookies, or raw environment files to the handoff.

## Maintenance

Update this skill when routes, selectors, fixtures, or startup requirements change, and rerun the recipe you changed. Do not turn an old pass into a current claim.
