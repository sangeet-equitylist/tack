# Deploying Tack

**Status: live at https://tack.equitylist.co since 2026-12-17.** Runs beside cairn on the `cairn` VM in project `equitylist-preview` (port 8089, Postgres database `tack`), behind the shared preview load balancer. Inbox behind IAP, open only to members of the `tack@equitylist.co` Google group; `/api/*` and `/overlay.js` public. Scripts and runbook: [`devops/README.md`](devops/README.md). Redeploy: `./devops/deploy.sh`.

## What has to run

- **One binary:** `make build-for-linux` produces `bin/tackserver-linux-amd64`, with the inbox and overlay embedded.
- **Postgres ≥ 14.** Run `tackserver migrate` as a deploy step, before restarting the server.
- **One config file**, `/etc/tack/tackserver.yaml` (see `tackserver.example.yaml`). Secrets go in `${env:}` references.

| Setting | Production value |
|---|---|
| `env` | `production`: refuses `inbox.devEmail` and requires `inbox.iapAudience` |
| `database.url` | `${env:DATABASE_URL}` |
| `server.addr` / `publicUrl` | `0.0.0.0:8089` / `https://tack.equitylist.co` |
| `inbox.iapAudience` | `/projects/<number>/global/backendServices/<inbox-backend-id>` |
| `projects` | `TACK-EQL-PREVIEWS` with `https://*.equitylist.co` (and localhost for developers) |

## Two backends, one process (IAP)

IAP can protect the inbox only. The overlay calls `/api/*` cross-origin from app pages, and IAP answers those preflights with a login redirect that a page's `fetch` can't follow. So the load balancer needs two backend services pointing at the same endpoint:

| Path | Backend | IAP |
|---|---|---|
| `/inbox`, `/inbox/*` | `tack-inbox-be` | **on** |
| everything else (`/api/*`, `/overlay.js`, `/api/health`) | `tack-be` | off: the project key and origin allowlist protect it |

Add a URL map path matcher for the review host that sends `/inbox*` to the inbox backend and everything else to the default. The server verifies the IAP JWT itself (`internal/iap`), so a request that skips IAP gets a 401 even if routing is wrong.

## Checks after a deploy

```sh
curl -s https://tack.equitylist.co/api/health
# preflight from a preview host: must echo the origin back
curl -si -X OPTIONS https://tack.equitylist.co/api/comments \
  -H 'Origin: https://pr-1.equitylist.co' -H 'Access-Control-Request-Method: POST' | grep -i access-control-allow-origin
# inbox without IAP must be refused
curl -s -o /dev/null -w '%{http_code}\n' https://tack.equitylist.co/inbox/api/me    # 401 if reached directly
```

## Monolith side (PR previews only)

The partial `app/views/shared/_visual_review.html.erb` renders only on woodpecker previews and in local development, behind `VISUAL_REVIEW_ENABLED=true`. `previewctl` will inject:

```
VISUAL_REVIEW_ENABLED=true
VISUAL_REVIEW_API=https://tack.equitylist.co
VISUAL_REVIEW_PROJECT=TACK-EQL-PREVIEWS
```

PR previews already allow any `connect-src` in their CSP, so no CSP change is needed.
