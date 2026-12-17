# Deploying Visual Review

Visual Review ships in two parts:

1. **The overlay** (`packages/overlay`): one script, `overlay.js` (~33 KB), that runs on the page being reviewed. This is all you need today.
2. **The API + dashboard** (`apps/api`, `apps/dashboard`): optional. Needed only for comments shared across the team. Until it's deployed, comments stay in each reviewer's own browser (localStorage).

## 1. Overlay in the EquityList monolith (current setup)

The monolith vendors the built script and loads it behind one environment variable.

| Piece | Where |
|---|---|
| Built script | `monolith_app/public/visual-review/overlay.js` |
| Script tag behind the flag | `monolith_app/app/views/shared/_visual_review.html.erb` |
| Rendered from | the `dashboard`, `shareholder`, `shareholder_new`, `employee_new`, `sign` and `grant_invite_react` layouts |
| Flag | `VISUAL_REVIEW_ENABLED=true` (any other value or unset: nothing is rendered) |
| Branch | `feat/visual-review-overlay` |

### Build and copy

```sh
cd visual-review
bun install
bun run build                       # -> packages/overlay/dist/overlay.js
cp packages/overlay/dist/overlay.js ../monolith_app/public/visual-review/overlay.js
```

Commit the copied file in the monolith. Rails serves it as a static file, because `RAILS_SERVE_STATIC_FILES=true` is already set in the k8s deployments.

### Turn it on

**Local**

```sh
cd monolith_app
VISUAL_REVIEW_ENABLED=true EQTY_ENV=india-dev foreman start -p 3102 -m web=1,vite=1 --procfile Procfile.local
```

Open https://localhost:3102, sign in and go to a company page. The **Review** pill appears at the bottom centre.

**Staging**: add to `k8s/staging/deployment.yaml`, in the web container's `env:` next to `METRICS_ENABLED`, and deploy:

```yaml
- name: VISUAL_REVIEW_ENABLED
  value: 'true'
```

**Production**: not yet. The flag applies to the whole environment, so customers would see the Review button too. First limit the partial to internal users:

```erb
<% if ENV["VISUAL_REVIEW_ENABLED"] == "true" && current_user&.admin? %>
```

### Monolith specifics

- **CSP:** `script-src` uses `strict-dynamic`, so the tag needs `nonce: true`. Without it the script is blocked.
- **Layouts without it:** pages on the `landing` layout (login, signup, company picker, onboarding) don't load the tool. That's expected.
- **Stale script:** after updating `overlay.js`, a hard refresh (`⌘⇧R`) skips the browser's cached copy.

### Turn it off

Remove the env var, or set it to anything other than `true`, and redeploy or restart.

## 2. Overlay on any other site

```html
<!-- no backend: comments stay in the browser's localStorage, every action is logged to the console -->
<script src="/path/to/overlay.js" defer></script>

<!-- with the API -->
<script src="https://REVIEW_HOST/overlay.js" data-api="https://REVIEW_HOST" defer></script>
```

If the site has a CSP, add a nonce (or allow the script's origin). With the API, also add `REVIEW_HOST` to `connect-src`.

## 3. API + dashboard (for shared comments, later)

One Bun process serves everything:
- the JSON API at `/api/*`
- the review dashboard at `/`
- the overlay at `/overlay.js`, built from source when the server starts

It needs Postgres and runs migrations itself on start.

### Requirements

- Bun ≥ 1.3, Postgres ≥ 14 (uses `gen_random_uuid()`)
- A Google OAuth client (web). Redirect URI: `https://REVIEW_HOST/api/auth/callback`

### Environment

| Var | Example | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Turns off dev login. Requires the Google vars below. |
| `DATABASE_URL` | `postgres://user:pass@host/visual_review` | |
| `PUBLIC_URL` | `https://review.equitylist.co` | Used for the OAuth redirect |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | | Required in production |
| `ALLOWED_DOMAIN` | `equitylist.co` | Only verified accounts from this Google Workspace domain can sign in |
| `ALLOWED_ORIGINS` | `https://*.equitylist.co` | Pages allowed to call the API with cookies. Comma separated; `*.` wildcards supported. |
| `PORT` | `8787` | |

### Run

```sh
bun install --production
NODE_ENV=production bun apps/api/src/index.ts
```

Host it on an `equitylist.co` subdomain (e.g. `review.equitylist.co`). The session cookie is `SameSite=None; Secure`. Keeping it on the same site as the app avoids browsers blocking third-party cookies.

### Connect the monolith to it

```erb
<%= javascript_include_tag "/visual-review/overlay.js", defer: true, nonce: true,
      data: { api: "https://review.equitylist.co" } %>
```

Then add `https://review.equitylist.co` to the monolith CSP's `connect-src` (`config/initializers/content_security_policy.rb`).

### Checks before going live

```sh
createdb visual_review_test
bun run test        # anchoring tests (happy-dom) + API tests against real Postgres
bun run typecheck
```

Then:
- Open `https://REVIEW_HOST/` and sign in with a company Google account. A non-company account must get a 403.
- On a staging page, add a comment and confirm it appears in the dashboard.
