# Visual Review

Internal QA tool: click an element on a live EquityList page, comment on it, triage the comments.

Start with `llm/README.md`. It covers architecture, decisions already made, the design system and known gotchas. Shipping: `deployment.md`. Running locally: `README.md`.

Rules:
- Bun only (`bun run test`, `bun run typecheck`, `bun run build`). Run tests via `bun run test`, never a root `bun test`.
- `packages/overlay/src/local.ts` and `apps/api` implement the same routes. Change both together.
- Don't reintroduce screenshots or the Chrome extension; the user dropped both.
- After changing the overlay, rebuild and copy `packages/overlay/dist/overlay.js` to `../monolith_app/public/visual-review/overlay.js`, then check it in the running app.
- Next work: `plan/backend/plan.md` (approved, not built). Read it before touching `apps/api`.
