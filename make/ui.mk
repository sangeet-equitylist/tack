##@ TypeScript (overlay + inbox)

.PHONY: ui
ui: overlay inbox ## Build the overlay and the inbox into internal/web for embedding

.PHONY: overlay
overlay: ## Build the overlay script and copy it into internal/web/sdk
	bun run --filter '@vr/overlay' build
	cp packages/overlay/dist/overlay.js packages/overlay/dist/shot.js $(WEB)/sdk/

.PHONY: inbox
inbox: ## Build the inbox app into internal/web/dist (served at /inbox/)
	@find $(WEB)/dist -mindepth 1 ! -name .gitkeep -delete
	bun build apps/dashboard/index.html --outdir $(WEB)/dist --public-path /inbox/ --minify \
		--define 'process.env.NODE_ENV="production"'

.PHONY: overlay-to-monolith
overlay-to-monolith: overlay ## Copy the built overlay into ../monolith_app/public/visual-review/
	cp packages/overlay/dist/overlay.js ../monolith_app/public/visual-review/overlay.js
