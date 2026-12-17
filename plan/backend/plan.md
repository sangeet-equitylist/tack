# Visual Review backend: generic multi-app service

> **Status (17 Dec 2026): built as a Go server in cairn's structure** (`cmd/reviewserver`, `internal/*`, `make/*.mk`), not the Bun API this plan first described. See `llm/README.md`.
> Still open: deployment and `devops/` (user: "discuss later"), and the monolith partial's `data-api`/`data-project` plus 16 layouts plus a test.

## Context
The overlay works and is integrated into the monolith, but comments live in each browser's localStorage, so teammates can't see each other's comments. The user wants one backend that **any app** can use, not just the monolith.

Decisions already made by the user:
- **Standalone service**, generic across apps.
- **Alias as author** on app pages (no accounts).
- **Inbox behind Google IAP.**
- **Hosting decided later**: build to run locally, plus a Dockerfile.
- **Scope: PR preview environments only, internal users only.** Not staging, not prod, no customers. That rules out prod-only work: no text hashing, no internal-user check, no staging/prod CSP or k8s changes.

The existing `apps/api` (Bun + Postgres, Google OAuth) is the starting point. It was never deployed, so its schema and auth can be reshaped freely.

**Why not the monolith DB:** there are many short-lived PR preview environments (woodpecker + `previewctl`, each with its own DB, URL injected as `APP_ROOT_URL`). Comments stored per environment would be scattered and deleted along with the environment. A central service keeps every environment's comments in one place.

### PR environment handling
- **PR environments are subdomains of `equitylist.co`** (user confirmed). One project, "EquityList", with `allowed_origins = ['https://*.equitylist.co', 'https://localhost:3102']`.
  - **User decision:** keep the broad wildcard, so other EquityList apps and subdomains can use the same project. Limiting the monolith to previews is the monolith gate's job, not the origin list's.
  - The matcher (`config.ts originAllowed()`) already handles it: it requires the `.equitylist.co` suffix and no `/` in the wildcard part, so any subdomain depth matches.
  - Tests: `pr-1.equitylist.co` and `pr-1.preview.equitylist.co` match. `evilequitylist.co`, `equitylist.co.evil.com` and `http://` (non-TLS) variants are rejected.
  - Environments are still kept apart by origin.
- **Comments are scoped per environment (user confirmed):** `url_key` = origin + path, so `pr-123` and `pr-456` never mix. The inbox adds an **Environment filter** (distinct origins in the project, newest first).
- **Comments outlive the environment.** The inbox still shows them; "Open on page" just stops working once the environment is gone.
- **CSP:** woodpecker previews already allow any `connect-src` (`content_security_policy.rb`, `Rails.env.woodpecker?` branch), so **no CSP change** is needed. Local development has the same permissive CSP. If it doesn't, add the review host to the development branch only.
- **Enabling it in previews:** `VISUAL_REVIEW_ENABLED`, `VISUAL_REVIEW_API` and `VISUAL_REVIEW_PROJECT` must be injected through `previewctl`'s environment config, which lives outside this repo. Document it in `deployment.md`.

Outcome:
- Any app adds one `<script data-project=…>` tag and its reviewers share comments.
- Triage happens in an IAP-protected inbox.

## Reference: cairn (`/Users/mac-el/workspace/equitylist/cairn`)
Cairn is the internal Go QA server (browser SDK capture + Postgres + React UI), **live at `https://cairn.equitylist.co`**. Hosting the review service next to it, e.g. at `review.equitylist.co` on the same infrastructure, is the natural default when hosting gets decided. The user chose to **use it as a reference for now**. Merging Visual Review into cairnserver stays open, to revisit once cairn is live. Patterns to copy:
- **Buckets:** a public id + an origin list per app, matching `projects` here. The id is a public name, not a credential; the origin list (answered in CORS preflights) is the real restriction. Config seeds buckets and the database owns them afterwards ("the file seeds; the table owns"). See cairn `DEPLOYMENT.md` §10 and `cairnserver.example.yaml` `capture.buckets`.
- **Preflights are answered only for listed origins, never `*`.** Document a `curl -X OPTIONS` check the way cairn `DEPLOYMENT.md` §10 does.
- **Script tag is the configuration:** cairn uses `data-bucket`, `data-enabled="false"` to switch off, and an ingest URL that defaults to the script's own host. Mirror this: `data-api` defaults to the origin `overlay.js` was loaded from, so the host appears once.
- **Kill switches:** a global `paused` flag plus a per-project `paused` column, effective on the next request with no redeploy.
- **Difference to keep:** cairn deliberately rejects wildcard origins. We need `https://*.equitylist.co` for PR environments, so if review ever moves into cairn, this has to be resolved there (wildcard support, or `previewctl` registering each PR origin).

## Trust constraints (lesson from Cairn's removal, EQ-1114)
Cairn's SDK was removed from the monolith on 30 Nov 2026 because antivirus software flagged it as an API collecting data. It wrapped fetch/XHR and posted batches to `cairn.equitylist.co`. Visual Review must never look like that:
- **Never wrap or patch** `fetch`, `XMLHttpRequest`, `history` or `console`. This is already true: URL changes are detected by polling. Keep it that way and record it in `llm/README.md` as a hard rule.
- **No network while off.** Requests start only after the user turns Review on, or opens a `#vr=` deep link. Already true; add a test asserting `mount()` makes no transport call until activation.
- **Keyboard while off: only the toggle.** Change `overlay.ts` so that while inactive, the document `keydown` listener reacts only to `⌥⇧C` and returns immediately for every other key. Register the full shortcut handler on activation and remove it on deactivation. Keystrokes are never sent anywhere.
- **Same-origin script:** apps vendor `overlay.js` and serve it themselves (the monolith uses `public/visual-review/`). `review.equitylist.co/overlay.js` is only for apps that can't vendor it.
- **Page text in anchors:** `anchor.text` stores up to 120 characters of element text. Previews run seed and demo data, so that's acceptable. ponytail note: switch to a text hash if the tool ever runs where real customer data is shown.
- **It can't run outside previews, even by accident.** The monolith partial renders only when `(Rails.env.woodpecker? || Rails.env.development?) && ENV["VISUAL_REVIEW_ENABLED"] == "true"`. A stray env var on staging or prod therefore does nothing. This gate is the only thing limiting the monolith to previews, because the project origin `*.equitylist.co` is intentionally broad.
- **Monolith integration, trimmed from the Cairn precedent:**
  - render on **all 16 layouts**, not 6 (Cairn found sessions on signing, data room, fundraising, grant invite and offer-letter pages missing until it did)
  - one test for the partial's gate (renders on woodpecker with the flag; not on production even with the flag), plus a CI shard entry in `test/ci_shards.yml`
  - no k8s manifest or CSP changes: previews get env vars from `previewctl`, and their CSP is already permissive

## Architecture

One Bun process, two route groups. Only the inbox group sits behind IAP, because cross-origin overlay calls can't pass IAP: IAP blocks preflight requests and redirects to its login page.

| Route group | Caller | Protection |
|---|---|---|
| `GET /overlay.js`, `/api/*` (page comments) | overlay on app pages, cross-origin | **public**; `x-vr-project: pk_…` header must match a project and the request `Origin` must be in that project's `allowed_origins` |
| `/inbox`, `/inbox/api/*` (all comments, triage) | people | **IAP**: verify the `x-goog-iap-jwt-assertion` JWT (ES256, Google JWKS, audience from env); identity = `x-goog-authenticated-user-email` |

On GKE (later) this means two Services/BackendConfigs pointing at the same pods. IAP is enabled only on the `/inbox` backend, with a URL map sending `/inbox*` to it and everything else to the public backend.

## Data (replace `apps/api/migrations/001_init.sql`; never deployed)

```sql
projects (id uuid pk, name text, public_key text unique,      -- readable public id, cairn-style e.g. "VR-EQL-APP"
          allowed_origins text[] not null, paused bool default false, created_at)
comments (id uuid pk, project_id fk, url_key text, full_url text, anchor jsonb, body text,
          status text check (open|in_progress|resolved|wontfix) default 'open',
          author_name text not null, assignee text null, resolved_by text null,
          user_agent text, created_at, updated_at, resolved_at)
replies  (id uuid pk, comment_id fk cascade, author_name text, body text, created_at)
index comments(project_id, url_key, status), comments(project_id, status, created_at)
```

- The `users` and `sessions` tables are dropped.
- `assignee` is free text (an alias or an email). That's enough for an internal tool.

## Changes

### API (`apps/api/src`)
- **`projects.ts` (new):**
  - `projectFromRequest(req)` looks up the project by `x-vr-project` and checks `Origin` against `allowed_origins`.
  - Reuse the wildcard matching logic from `originAllowed()` in `config.ts`, generalised to take the project's list.
  - Cache projects in memory for 60 s.
- **`iap.ts` (new):** `iapUser(req)` verifies the JWT with `crypto.subtle` (ES256), using JWKS from `https://www.gstatic.com/iap/verify/public_key-jwk` (cached).
  - Checks `aud === IAP_AUDIENCE` and `exp`, and returns the email.
  - Dev bypass: `DEV_IAP_EMAIL` env, only when not in production (same guard style as `config.devLogin`).
- **`comments.ts`:**
  - Keep `urlKey`, the zod schemas and the SQL shape.
  - Replace `me: User` with `project_id` and an author string.
  - `CreateSchema` and `ReplySchema` gain `author_name: z.string().trim().min(1).max(40)`.
  - `listComments` is always scoped to `project_id`. The inbox may pass `project` as a filter.
  - Drop the author-only edit check, since aliases can't prove identity.
- **`server.ts`:**
  - Split `api()` into `pageApi()` (project guard + CORS for the project's origin, **no credentials**) and `inboxApi()` (IAP guard, same-origin).
  - Keep the zod, UUID and error mapping.
  - Routes:
    - Page: `GET/POST /api/comments`, `GET/PATCH /api/comments/:id`, `POST /api/comments/:id/replies`. These are the same routes `local.ts` serves, so the overlay contract doesn't change.
    - Inbox: `GET /inbox/api/projects`, `GET /inbox/api/comments` (filters: project, status, url_contains, author, assignee, q), `GET/PATCH /inbox/api/comments/:id`, `POST /inbox/api/comments/:id/replies`. Inbox replies and status changes record the IAP email in `author_name` / `resolved_by`.
  - `/inbox` serves the dashboard HTML import. `/` redirects to `/inbox`.
- **Delete `auth.ts`** (Google OAuth, sessions, dev login). Remove the Google and session vars from `config.ts`. Add `IAP_AUDIENCE` and `DEV_IAP_EMAIL`.
- **`scripts/project.ts` (new CLI):**
  - `bun run project:create "<name>" "<origin,origin>"` prints the `pk_…` key.
  - `project:list`
  - `project:origins <key> "<origins>"`
- **Abuse limits:** keep the zod size caps. Add `ponytail:` notes:
  - no rate limit; add a per-project limit if a key is abused
  - origin checks are browser-enforced; a script can fake them, which is fine for internal use
- **`Dockerfile` (new):** `oven/bun` image, `bun install --production`, `CMD bun apps/api/src/index.ts`.

### Overlay (`packages/overlay/src`)
- **`script.ts`:**
  - Read `data-project` along with `data-api`.
  - When `data-project` is set but `data-api` isn't, default `data-api` to the origin `overlay.js` was loaded from (cairn pattern).
  - The API transport sends the `x-vr-project` header and uses `credentials: 'omit'`.
  - No `data-api` → `localTransport`, unchanged.
- **`overlay.ts`:**
  - Remove the `signIn` / `AuthError` / "Sign in" button path.
  - Map 401/403 to the dock error "This site isn't allowed for this review project".
  - `Transport` drops `signIn`.
  - The "Dashboard" link in the thread becomes `${base}/inbox#c=<id>`.
- **`local.ts`:** unchanged; the route contract stays the same.

### Inbox (`apps/dashboard/src/App.tsx`)
- API base becomes `/inbox/api`.
- Add a project switcher (remembered in localStorage) and an "All projects" option.
- Tabs: Open / Resolved / All. Filters: **environment (origin)**, page, author, assignee (free text), text. New inbox route: `GET /inbox/api/environments?project=` returns the distinct origins with their latest comment date.
- Drawer:
  - status select and assignee text field
  - replies, attributed to the IAP email
  - "Open on page" link (`full_url#vr=id`)
  - alias authors shown with initials (same scheme as the overlay `avatar()`)
- No sign-in screen; IAP handles it. If the inbox API returns 401 (no IAP header in dev), show "Open this through IAP".

### Monolith (branch `feat/visual-review-overlay`)
- Partial `app/views/shared/_visual_review.html.erb`:
  - Gate: `(Rails.env.woodpecker? || Rails.env.development?) && ENV["VISUAL_REVIEW_ENABLED"] == "true"`.
  - Add `data: { api: ENV["VISUAL_REVIEW_API"], project: ENV["VISUAL_REVIEW_PROJECT"] }`. Without them the overlay stays in local mode.
- Render the partial on all 16 layouts (the same set the removed `_cairn_capture` partial used; see commit `c5734c344a`).
- `test/views/visual_review_partial_test.rb` (Minitest) plus a `test/ci_shards.yml` entry. Run `ruby .github/workflows/ci_shards.rb verify` afterwards.
- `previewctl` env config (outside the repo) sets the three `VISUAL_REVIEW_*` vars for previews. Document it in `deployment.md` and `docs/visual-review.md`.

### Docs
- **`deployment.md`:** replace the API section with:
  - projects CLI
  - env vars
  - Docker
  - **IAP on GKE**: two backends, the URL map, `IAP_AUDIENCE` format `/projects/<num>/global/backendServices/<id>`
- **`llm/README.md`:**
  - status
  - decision rows for multi-project, alias + IAP, two route groups
  - remove the Google OAuth notes
- **`README.md`:** local run steps.

## Verification
- **`apps/api/test/api.test.ts`** (rewrite, real Postgres `visual_review_test`):
  - Create a project with `allowed_origins ['https://*.equitylist.co']`. Origin cases: nested and single subdomains pass; `evilequitylist.co`, `equitylist.co.evil.com` and `http://pr-1.equitylist.co` fail.
  - Page API with a valid key + origin: create, then list by page (query string ignored), reply, patch to resolved (`resolved_at` set). `author_name` round-trips; anchor stays a jsonb object.
  - Wrong key → 401. Allowed key + foreign origin → 403. Missing `author_name` → 400.
  - Project isolation: a comment made in project A isn't listed for project B's key.
  - Inbox without an IAP header → 401. With `DEV_IAP_EMAIL` → lists across projects; reply records the email.
  - `iapUser`: reject a bad signature / wrong audience / expired token, using a locally generated ES256 key and JWKS (inject the JWKS for the test).
- **Overlay:** `bun run test` (anchoring), typecheck.
- **End to end, locally:**
  1. `DEV_IAP_EMAIL=me@equitylist.co bun run dev`
  2. `bun run project:create "Fixture" "http://localhost:3000"`
  3. Point `fixtures/test.html` at the API with `data-api` + `data-project`.
  4. Comment as two aliases in two browser contexts; confirm each sees the other's comment.
  5. Open `http://localhost:8787/inbox`, resolve the comment, and check the pin disappears on reload.
- **Monolith:**
  - Locally (development env) with the three vars, comment on 3102 and check it in the inbox.
  - Run `PARALLEL_WORKERS=1 bundle exec rails test test/views/visual_review_partial_test.rb`.
  - On one real preview: set the vars through `previewctl`, comment there, and confirm the inbox Environment filter shows that preview's host.
