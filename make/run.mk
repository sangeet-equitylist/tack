##@ Run

# Local only: the inbox treats every request as INBOX_EMAIL instead of
# verifying IAP. tackserver refuses this setting when env is production.
INBOX_EMAIL ?= dev@equitylist.co

.PHONY: serve
serve: db-create ## Serve on :8089 with migrations, seeded projects and the IAP bypass
	TACK_INBOX_DEV_EMAIL=$(INBOX_EMAIL) go run -ldflags "$(LDFLAGS)" ./cmd/tackserver -c tackserver.example.yaml serve --migrate

.PHONY: fixture
fixture: ## Serve fixtures/test.html on :3000 (overlay in local or API mode)
	bun --port=3000 fixtures/test.html

.PHONY: config
config: ## Print the configuration tackserver would run with
	@go run ./cmd/tackserver -c tackserver.example.yaml config

.PHONY: projects
projects: ## List projects
	@go run ./cmd/tackserver -c tackserver.example.yaml project list
