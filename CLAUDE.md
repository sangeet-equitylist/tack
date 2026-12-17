# Tack

Internal QA tool: click an element on a live EquityList page (PR previews), comment on it, triage the comments in an inbox.

Start with `llm/README.md`. It covers architecture, the decisions already made, the design system and known gotchas. Running locally: `README.md`. Hosting notes: `deployment.md`. Design history: `plan/backend/plan.md`.

Rules:
- The server is Go, built the way cairn is (`../cairn`): `make check` before you finish, and keep every Go file under 150 lines. Bun is only for building and testing the TypeScript; never run a root `bun test`.
- `packages/overlay/src/local.ts` and the Go page routes (`internal/api/page.go`) implement the same contract. Change both together.
- The trust rules are hard: never wrap `fetch`, XHR, `history` or `console`; make no network calls until the tool is turned on; listen only for `⌥⇧C` while it's off.
- Don't reintroduce screenshots, accounts for commenters, or the Chrome extension; the user dropped all three.
- After changing the overlay, run `make build` (embeds it) and `make overlay-to-monolith`, then check it in the running app.
- Deployment (`devops/`, real IAP) is deliberately not built yet. Ask before adding it.
