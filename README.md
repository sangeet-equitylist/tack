# Visual Review

Click any element on a page, leave a comment, triage comments in a dashboard. Internal tool, Google sign-in restricted to `@equitylist.co`.

```
packages/overlay/   on-page UI (picker, pins, threads), loaded via a script tag
apps/api/           Bun.serve + Bun.sql (Postgres). Also serves the dashboard at / and /overlay.js
apps/dashboard/     React inbox (bundled by Bun's HTML import, no separate build)
```

## Run locally

```sh
bun install
createdb visual_review
bun --port=3000 fixtures/test.html                               # sample page, no backend needed
DEV_LOGIN=1 ALLOWED_ORIGINS=http://localhost:3000 bun run dev   # optional API on :8787, migrates on start
```

Sign in without Google at `http://localhost:8787/api/auth/dev?email=you@equitylist.co` (only when `DEV_LOGIN=1` and not production).

## Using it

- **Turn on**: click **Review** (bottom right) or `Alt+Shift+C`.
- **Pick a mode** the first time: **Commenter** (add comments) or **Reviewer** (change status). You can switch any time. Everyone sees all comments and can reply in either mode.
- **Commenting**: **+ Comment** (or `C`), hover, click the element, type, `⌘/Ctrl+Enter`.
  While picking: `↑` parent, `↓` back down, `←/→` siblings, `Enter` select, `Esc` cancel. The `↑` level sticks: go up once from a table cell and every row you hover is selected whole.
- **Shortcuts** (when on, not typing): `C` comment · `J/K` next/prev comment · `R` reply · `L` list · `M` switch mode · `Esc` close/turn off · `?` help. `Alt+Shift+C` works anywhere.
- **Links**: each comment saves its page URL. `page#vr=<id>` (the "Copy link" / dashboard "Open on page" buttons) opens the page, scrolls to the element and opens the thread.
- **Detached** (grey pin): the element couldn't be found any more. The pin is shown at its original position.

## Add to a page (script tag)

No backend (comments in localStorage, every action `console.log`ged):

```html
<script src="overlay.js" defer></script>   <!-- bun run build -> packages/overlay/dist/overlay.js -->
```

With the API:

```html
<script src="https://REVIEW_HOST/overlay.js" data-api="https://REVIEW_HOST" defer></script>
```

The page's origin must be in `ALLOWED_ORIGINS`. Wildcards are supported, e.g. `https://*.equitylist.co`.

## Env (API)

| var | default | |
|---|---|---|
| `DATABASE_URL` | `postgres://localhost/visual_review` | |
| `PUBLIC_URL` | `http://localhost:8787` | used for the OAuth redirect `${PUBLIC_URL}/api/auth/callback` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | required in production |
| `ALLOWED_DOMAIN` | `equitylist.co` | |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:3000` | pages allowed to call the API |
| `DEV_LOGIN` | off | `1` enables `/api/auth/dev` outside production |

Session cookie is `SameSite=None; Secure`, because the overlay calls the API cross-origin. Host the API on an `equitylist.co` subdomain so the cookie stays same-site with the app.

## Test

```sh
createdb visual_review_test
bun run test        # anchoring (happy-dom) + API (real Postgres)
bun run typecheck
```
