# About page

Readers open About for attribution, contributors, sources, and contact.

The spec is `frontend/e2e/specs/about.spec.ts`. It covers `/about`. The header link is `e2e/specs/navbar.spec.ts`, test `About link navigates to /about` (`page.locator('header').getByRole('link', { name: 'About', exact: true })`). That test asserts the destination URL; also check the About heading before calling the path verified. `/en/about` is a separate load when localized routes change.

No backend is required. `/up` does not prove the page rendered.

```sh
scripts/verify-anonymous-playwright.sh e2e/specs/about.spec.ts "$VERIFY_EVIDENCE" about
```

Require five passing tests, no skips, and a trace that shows the localized page. For the navbar test, change the spec and the output name.
