# Tack

Click any element on a page, leave a comment, triage comments in an inbox. Internal QA tool, used on EquityList PR preview environments.

```
packages/overlay/    the on-page tool (TypeScript, closed Shadow DOM), loaded by a script tag
apps/dashboard/      the inbox (React), built and embedded into tackserver
cmd/tackserver/    the server (Go): comment API, inbox at /inbox/, overlay at /overlay.js
internal/            config · origin · store (Postgres) · iap · api · web (embedded assets) · serverd
make/                make targets, one file per concern (cairn layout)
```

The server follows cairn's structure: one Go binary, YAML config with `${env:}` references, embedded goose migrations, and the UI and script embedded with `go:embed`.

## Run locally

Needs Go 1.27, Bun and a local Postgres.

```sh
bun install
make build              # overlay + inbox, then bin/tackserver with both embedded
make serve              # :8089, migrates, seeds TACK-EQL-PREVIEWS, inbox bypasses IAP as dev@equitylist.co
make fixture            # :3000 — /test (no backend) and /shared (talks to :8089)
```

- **Inbox:** http://localhost:8089/inbox/
- **Overlay with shared comments:** http://localhost:3000/shared
- **Overlay with no backend (localStorage):** http://localhost:3000/test

`make help` lists every target.

## Two ways to load the overlay

```html
<!-- no backend: comments in this browser's localStorage, every action logged to the console -->
<script src="overlay.js" defer></script>

<!-- shared comments: data-api defaults to the host the script was loaded from -->
<script src="https://TACK_HOST/overlay.js" data-project="TACK-EQL-PREVIEWS" defer></script>

<!-- vendored script (served by the app itself), remote API -->
<script src="/visual-review/overlay.js" data-api="https://TACK_HOST" data-project="TACK-EQL-PREVIEWS" defer></script>
```

## Using it

- **Turn it on:** click **Review** at the bottom centre, or press `⌥⇧C` / `Alt+Shift+C`.
- **First time:** type the name your comments should show. There are no accounts; the name is saved in the browser. Then pick **Commenter** (add comments) or **Reviewer** (change status). Switch any time with `M`.
- **Comment:** press `C`, hover, click, type, then `⌘↵`.
  - `↑` selects the container around the element, and the level sticks: one `↑` from a table cell selects whole rows.
- **Hints:** the strip above the dock always shows the keys that work right now. Press `?` for the full list.
- **Links:** "Copy link" gives `page#vr=<id>`, which opens the page, scrolls to the element and opens the thread.

## Projects

A project is an app allowed to post comments. Its key ships in the page, so it's a public name, not a secret. Its **origin list** is what restricts posting, checked in the CORS preflight and again on every request. `https://*.equitylist.co` admits every subdomain, which is how PR previews work without registering each one.

```sh
bin/tackserver project list
bin/tackserver project create VR-OTHER-APP --name "Other app" --origin https://other.example.com
bin/tackserver project origins VR-OTHER-APP --origin https://other.example.com --origin http://localhost:5173
bin/tackserver project pause TACK-EQL-PREVIEWS     # refuse page requests within 10 s, no redeploy
bin/tackserver project resume TACK-EQL-PREVIEWS
```

Projects listed in `tackserver.example.yaml` are created the first time the server starts, and left alone after that.

## Test

```sh
make db-test-create     # once: the throwaway database the API tests rebuild each run
make check              # gofmt, go vet, 150-line file guideline, typecheck, Go + overlay tests
```

## Deployment

Not decided yet. `deployment.md` holds the notes so far, and cairn's `devops/` is the likely template.
