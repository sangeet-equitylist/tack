# `llm/`: context for coding agents working on Tack

Tack is an internal QA tool for the EquityList app. You click any element on a live page, comment on it, and the comment stays pinned to that element. Reviewers triage the comments (reply, resolve, reopen). This file is the map: what lives where, the decisions already made, and the gotchas that cost time before.

Read `README.md` for running locally and `deployment.md` for hosting notes (hosting is not decided yet). The design history is in `plan/backend/plan.md`.

## Status (Dec 2026)

- **Deployed 2026-12-17:** https://tack.equitylist.co, on cairn's VM in `equitylist-preview` (not `angellist-india-production`, despite cairn's own scripts). See `devops/README.md`; redeploy with `./devops/deploy.sh`. DNS zone `equity-list` lives in `angellist-india-production`. Scripts are additive only.
- **Built:** the Go server (`tackserver`), modelled on cairn's structure. It serves:
  - the comment API for the overlay
  - the inbox at `/inbox/`, behind IAP
  - the overlay at `/overlay.js`
  - Tests run against real Postgres (`make check`).
- **Not built yet (user said "deployment we will discuss later"):**
  - hosting, `devops/` scripts and a real IAP setup
  - the monolith partial passing `data-api` / `data-project`, rendered on all 16 layouts with its test
- **The overlay still runs with no backend** when the script tag has no `data-project`: comments go to localStorage (`local.ts`).
- **Monolith:** integrated on branch `feat/visual-review-overlay`, behind `VISUAL_REVIEW_ENABLED=true`, currently in local mode. See `monolith_app/llm/visual-review.md`.
- The Chrome extension was **removed on purpose** (user decision). Don't bring it back.

## Decisions made by the user (don't re-litigate)

| Decision | Detail |
|---|---|
| Server | **Go, structured and built like cairn** (`/Users/mac-el/workspace/equitylist/cairn`): cobra CLI, YAML config with `${env:}`, pgx + embedded goose migrations, chi, `go:embed` for the UI and script, `make/*.mk`, 150-line file guideline. Bun is only for building and testing the TypeScript. |
| Generic, many apps | **Projects** = public key + origin allowlist (cairn's bucket model). One `TACK-EQL-PREVIEWS` project with `https://*.equitylist.co` covers every PR preview. |
| Scope | **PR preview environments only, internal users only.** The monolith partial is gated to `Rails.env.woodpecker? \|\| development?`. |
| Comments per environment | `url_key` = origin + path, so PR-123 and PR-456 never mix. The inbox filters by environment (origin). |
| No screenshots | A comment saves its **page link** plus element locators. Deep link: `page#vr=<id>`. |
| Two modes | **Commenter** and **Reviewer**, stored in localStorage `vr:mode`, switched with `M`. Both can reply. |
| Visibility | Everyone sees all comments. |
| Identity | **Alias on pages, no accounts.** Asked once, stored as `vr:name`, sent as `author_name` on create, reply and patch. Accepted as trusted: it's an internal tool. **Inbox actions use the verified IAP email** (`author_name` / `resolved_by`); any alias the client sends there is ignored. |
| Inbox protection | **Google IAP.** IAP can't sit in front of `/api/*` (it breaks CORS preflights), so only `/inbox*` goes behind it, and the server verifies the IAP JWT itself (`internal/iap`). |
| Delivery | Script tag only, no extension. The monolith vendors `overlay.js` under `public/`, so nothing loads from an outside host. |

## Layout

```
cmd/tackserver/main.go          signal handling → serverd.Execute
internal/serverd/                 cobra: serve [--migrate], migrate [--down], config, project {list,create,origins,pause,resume}, version
internal/config/                  Config + Defaults, Load (search paths, ${env:NAME:-fallback}, strict YAML), TACK_* env, Validate
internal/origin/                  allowlist matching: exact scheme://host[:port], or scheme://*.domain (any depth)
internal/store/                   pgx pool; migrations/00001_init.sql (projects, comments, replies); projects/comments/query/patch
internal/iap/                     ES256 JWT check against Google's JWKS (cached, refetched on unknown kid)
internal/api/                     chi router: page routes (cors → pageProject guard) and inbox routes (inboxUser guard)
internal/web/                     go:embed dist/ (inbox, served at /inbox/) and sdk/overlay.js; .gitkeep placeholders
packages/overlay/src/             overlay.ts (UI), anchor.ts, local.ts (no-backend transport), script.ts (entry)
apps/dashboard/                   inbox React app; `make inbox` builds it with --public-path /inbox/
fixtures/test.html | shared.html  local mode | API mode (talks to :8089, project TACK-EQL-PREVIEWS)
make/                             help, build, ui, test, check, db, run, clean
```

## How it works

- **Transport seam:** `overlay.ts` only talks to `Transport.request(method, path, body)`.
  - `local.ts` and the Go page routes implement the **same contract**: `GET /api/comments?page_url=`, `POST /api/comments`, `GET|PATCH /api/comments/:id`, `POST /api/comments/:id/replies`.
  - Change one and you must change the other.
  - The API transport sends `X-Tack-Project` with `credentials: 'omit'`. There are no cookies anywhere on the page path.
- **Page guard order** (`api/page.go`), cheapest first:
  1. the key exists (401 if not)
  2. not paused, globally or per project (503)
  3. the `Origin` is in that project's list (403). A missing Origin is accepted only with `Sec-Fetch-Site: same-origin`.
  - A create's URL must be on the posting page's own origin, so the environment label can't be faked.
  - The CORS preflight is a coarse pass (any project's origins), because preflights don't carry header values.
- **Inbox:** every `/inbox/api/*` route needs `Options.Identity`: the IAP verifier, or `inbox.devEmail` locally (refused in production).
- **Project cache:** the API keeps the project table in memory for 10 s (`api.projectTTL`). A CLI pause or origin change takes effect within that window.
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

1. **Empty `replies` must serialise as `[]`:** use `omitzero`, not `omitempty`. `omitempty` dropped the empty slice, and the overlay crashed on `data.replies.map` for every thread without replies. A test asserts `replies` is present. The anchor is stored as validated, re-encoded JSON (unknown fields dropped); a test asserts that too.
2. **Bun 1.3 uses isolated installs** in workspaces, so a root `bun test` can't resolve `happy-dom`. Run `bun run test`, which runs each package's tests separately.
3. **The overlay host must be its own top-level stacking context.** `tack-root` gets `position:fixed; z-index:2147483647; width/height:0`. Without it the app's z-indexed header covered the thread panel.
4. **Closed shadow root:** Playwright locators can't reach inside it. Drive the overlay with the keyboard (`⌥⇧C`, `C`, arrows, `Enter`, `⌘↵`) and mouse coordinates, then check with screenshots or by reading localStorage.
5. **`textContent` vs `innerText`:** anchors use `textContent` (layout-independent, so matching stays stable). The composer's context label uses `innerText` so table cells don't run together ("MDMerideth…").
6. **Leader line on wide elements:** table rows span under the panel. Start the line just left of the panel (`min(right, panel.left - 56)`), or rise to the panel's bottom edge when the element is below it.
7. **A module `<script>` has no `document.currentScript`.** `script.ts` then reads no `data-api` and falls back to local mode. That's fine for `fixtures/test.html`; production embeds use a classic deferred script.
8. **Typing detection inside a closed shadow root:** from document-level listeners, `composedPath()` stops at the host, so `composedPath()[0]` is never our `<input>`. `typing()` checks `root.activeElement` for events from inside the overlay. Before this fix, typing a name or reply fired single-key shortcuts (`J` re-rendered the dock and stole focus; `M` switched mode).
9. **`/overlay.js` is served with `no-cache`.** With `max-age`, browsers kept running stale builds during testing.
10. **The keyboard trust rule:** while the tool is off, the only document key listener reacts to `⌥⇧C` and returns at once for everything else. The full shortcut handler (`onShortcut`) is added on activation and removed on deactivation. Cairn's SDK was removed from the monolith (EQ-1114) after antivirus flagged it as collecting data. **Never wrap `fetch`, XHR, `history` or `console`.**
11. **`.gitignore` must not contain a bare `dist`:** it would hide `internal/web/dist/.gitkeep`, and the Go embed fails on a fresh clone.
12. **The local `tack` database** once had the old Bun schema. If `migrate` fails with "relation already exists", run `make db-reset`.

## Verifying changes

```sh
make db-test-create   # once
make check            # gofmt, vet, 150-line guideline, typecheck, Go (real Postgres) + overlay tests
make build && make serve      # :8089, inbox at /inbox/ as dev@equitylist.co
make fixture                  # :3000/shared (API mode), :3000/test (local mode)
```

For a two-person check, open `/shared` in two Playwright contexts with different `vr:name` values. Each should see the other's comments, and `localStorage['vr:comments']` should stay empty.

**In the real app:** run `make overlay-to-monolith` and refresh https://localhost:3102 (the Pied Piper (US) company works well for testing). Local Rails uses a self-signed cert, so in Playwright create a context with `ignoreHTTPSErrors: true`. Ask the user for local login credentials; don't hard-code or store them.

After UI changes, screenshot each state:
- off pill, mode prompt, idle dock
- picking (hover label + hint strip)
- composer
- thread (reviewer + commenter)
- list
- shortcuts
