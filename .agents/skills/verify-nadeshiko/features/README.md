# Nadeshiko verification map

Run the launch and doctor steps in [verify-nadeshiko](../SKILL.md), then the recipe below. Browser recipes are anonymous and read-only. The HTTP recipe calls the local API. `scripts/verify-anonymous-playwright.sh` is the browser command. It refuses a non-loopback base URL.

| Feature | Harness | Recipe |
| --- | --- | --- |
| [About](about.md) | `frontend/e2e/specs/about.spec.ts` | No corpus. Also `e2e/specs/navbar.spec.ts` for the header link. |
| [Search](search.md) | `frontend/e2e/specs/search/search-results.spec.ts` | Local backend and the fixtures the spec names. |
| [Media](media.md) | `frontend/e2e/specs/media.spec.ts` | Local backend with catalog rows. |
| [Sentence](sentence.md) | `frontend/e2e/specs/sentence.spec.ts` | A real `彼女` hit, its translation, and a reachable image. |
| [HTTP](http.md) | `scripts/verify-http.sh` plus the named Vitest files | Declared media and segment ids, not a nonempty 200. |

About needs no database. The other browser recipes need a local backend. A frontend health response is not that backend.

List the entry points the change affects and exercise each one. A direct load does not prove a header link or a legacy redirect. If a path has no harness, add one or report it unverified. Discord is out of scope.
