# `llm/`: context for coding agents working on Visual Review

Visual Review is an internal QA tool for the EquityList app. You click any element on a live page, comment on it, and the comment stays pinned to that element. Reviewers triage the comments (reply, resolve, reopen). This file is the map: what lives where, the decisions already made, and the gotchas that cost time before.

Read `deployment.md` (repo root) for shipping, and `README.md` for running locally.

**Next work (approved plan, not built yet):** `plan/backend/plan.md` covers the shared backend: multi-app projects, alias authors, inbox behind IAP, PR-preview-only use in the monolith, and the trust rules learned from Cairn's removal.

## Status (Dec 2026)

- **The overlay is the product right now.** It runs **with no backend**: comments are stored in localStorage (`vr:comments`) and logged to the console. See `packages/overlay/src/local.ts`.
- **Integrated into the monolith** on branch `feat/visual-review-overlay`, behind `VISUAL_REVIEW_ENABLED=true`. See `monolith_app/llm/visual-review.md`.
- The API + dashboard (`apps/api`, `apps/dashboard`) are built and tested, but **not deployed**. The user said "forget about backend, will set it up later".
- The Chrome extension was **removed on purpose** (user decision). Don't bring it back.

## Decisions made by the user (don't re-litigate)

| Decision | Detail |
|---|---|
| Runtime | **Bun** everywhere (`Bun.serve`, `Bun.sql`, `bun build`, `bun test`). No Node, Vite, Hono or ORM. |
| No screenshots | A comment saves its **page link** plus element locators. Deep link: `page#vr=<id>`. |
| Two modes | **Commenter** (pick elements, add comments) and **Reviewer** (change status, resolve). Chosen when turning the tool on, stored in localStorage `vr:mode`, switchable with `M`. Both can reply. |
| Visibility | Everyone sees all comments, from every author. |
| Identity | **Alias, no accounts.** Asked once on first activation ("What should we call you?"), stored in localStorage `vr:name`, sent as `author_name` on comments and replies. Click the dock avatar to change it; old comments keep the name they were posted with. When the API is used, its session user wins and `author_name` is ignored (zod strips it). |
| Delivery | Script tag only, no extension. |
| Auth (when the API is used) | Google sign-in limited to verified `@equitylist.co` accounts. |

## Layout

```
packages/overlay/src/
  overlay.ts    UI + behaviour (closed Shadow DOM). mount(transport) is the only export that matters.
  anchor.ts     getAnchor(el) / findAnchor(doc, anchor): store several locators, find the element again
  local.ts      localTransport: answers the same routes as apps/api, backed by localStorage + console.log
  script.ts     entry: data-api on the <script>? -> fetch transport : localTransport
packages/overlay/test/anchor.test.ts   bun:test + happy-dom
apps/api/src/   server.ts (Bun.serve routes), comments.ts (zod + SQL), auth.ts (Google OAuth, sessions),
                config.ts (env, origin allowlist), db.ts (Bun.sql + migration runner)
apps/api/migrations/001_init.sql       users, sessions, comments, replies
apps/api/test/api.test.ts              real Postgres (visual_review_test), starts the server on port 0
apps/dashboard/  React inbox, bundled by Bun's HTML import (served at / by apps/api)
fixtures/test.html                     sample page, loads the overlay source directly (no build needed)
```

## How it works

- **Transport seam:** `overlay.ts` only talks to `Transport.request(method, path, body)`.
  - `local.ts` and `apps/api` implement the **same routes**: `GET /api/comments?page_url=`, `POST /api/comments`, `GET|PATCH /api/comments/:id`, `POST /api/comments/:id/replies`.
  - Change one and you must change the other.
- **Anchoring** (`anchor.ts`): stores `css` (prefers `#id` / `data-testid` / `data-qa` / `data-cy`, then an nth-of-type path), `xpath`, `tag`, `classes`, `text` (first 120 chars of normalised `textContent`), a `stable` flag and the creation `rect`.
  - `findAnchor` tries, in order: css with a text check, then xpath with a text check, then a text search within the same tag. Otherwise it returns `null`, and the pin shows as **detached** (grey) at its old position.
  - Never "fall back" to an element whose text doesn't match. That attaches comments to the wrong row, which is worse than detached. A test covers this.
- **Page key** = `origin + pathname` (query string and hash dropped), so `?page=1` and `?page=2` share comments. `full_url` keeps the exact URL.
- **SPA support:** a throttled `MutationObserver` re-resolves missing anchors, and the URL is polled every 700 ms (no history patching).
- **Picking:** hover takes the deepest element. `depth` counts how many times the user pressed `↑` and **sticks**, so after one `↑` from a `<td>` every hovered row is selected whole. `keyLock` ignores mouse movement under 12px after an arrow key; without it, jitter snapped the selection back to the cell.
- **Keyboard:** the global listener runs in the **capture phase** and calls `stopImmediatePropagation` on handled keys, so the app's own shortcuts don't also fire. Single-key shortcuts are skipped while typing or when a modifier key is held.

## Design system ("redline")

Legal docs are marked up in crimson. Review marks are crimson so they never look like part of the indigo app.

| Token | Value |
|---|---|
| Redline (review marks only: hover outline, pins, main action, leader line) | `#D6293E` |
| Dock graphite / control | `#24212C` / `#35313F` |
| Ink / mute / rule | `#1E1C24` / `#76727F` / `#E8E6ED` |
| Status: in progress / resolved / won't fix | `#C27100` / `#1F8456` / `#8E8A97` |
| Type | Inter (already loaded by the host page) → system-ui. Keycaps use Inter, **not monospace**. |
| Radius scale | dock 14, cards 12, buttons 8, keycaps 5 |

- The dock sits at **bottom centre**, because Intercom occupies bottom-right in the app.
- The memorable element is the **dashed leader line** from the selected element to its open thread. Keep everything else quiet.
- Avoid: ALL-CAPS labels, metadata joined with "·", monospace labels, identical shadows on everything.

## Gotchas (each one cost a debugging round)

1. **`Bun.sql` + jsonb:** pass the object (`${input.anchor}::jsonb`). `JSON.stringify(...)::jsonb` double-encodes it into a JSON *string*, and the overlay then crashes on `anchor.rect.x`. A test asserts this.
2. **Bun 1.3 uses isolated installs** in workspaces, so a root `bun test` can't resolve `happy-dom`. Run `bun run test`, which runs each package's tests separately.
3. **The overlay host must be its own top-level stacking context.** `visual-review-root` gets `position:fixed; z-index:2147483647; width/height:0`. Without it the app's z-indexed header covered the thread panel.
4. **Closed shadow root:** Playwright locators can't reach inside it. Drive the overlay with the keyboard (`⌥⇧C`, `C`, arrows, `Enter`, `⌘↵`) and mouse coordinates, then check with screenshots or by reading localStorage.
5. **`textContent` vs `innerText`:** anchors use `textContent` (layout-independent, so matching stays stable). The composer's context label uses `innerText` so table cells don't run together ("MDMerideth…").
6. **Leader line on wide elements:** table rows span under the panel. Start the line just left of the panel (`min(right, panel.left - 56)`), or rise to the panel's bottom edge when the element is below it.
7. **A module `<script>` has no `document.currentScript`.** `script.ts` then reads no `data-api` and falls back to local mode. That's fine for `fixtures/test.html`; production embeds use a classic deferred script.
8. **Typing detection inside a closed shadow root:** from document-level listeners, `composedPath()` stops at the host, so `composedPath()[0]` is never our `<input>`. `typing()` checks `root.activeElement` for events from inside the overlay. Before this fix, typing a name or reply fired single-key shortcuts (`J` re-rendered the dock and stole focus; `M` switched mode).
9. **The API serves `/overlay.js` with `no-cache`.** With `max-age`, browsers kept running stale builds during testing.

## Verifying changes

```sh
bun run test && bun run typecheck && bun run build
bun --port=3000 fixtures/test.html     # sample page, rebuilds the overlay on refresh
```

**In the real app:** copy the build into `monolith_app/public/visual-review/overlay.js` and refresh https://localhost:3102 (the Pied Piper (US) company works well for testing). Local Rails uses a self-signed cert, so in Playwright create a context with `ignoreHTTPSErrors: true`. Ask the user for local login credentials; don't hard-code or store them.

After UI changes, screenshot each state:
- off pill, mode prompt, idle dock
- picking (hover label + hint strip)
- composer
- thread (reviewer + commenter)
- list
- shortcuts
