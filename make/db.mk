##@ Database

.PHONY: db-create
db-create: ## Create the database
	@psql -d "$(ADMIN_URL)" -c "create database $(DB);" >/dev/null 2>&1 && echo "created $(DB)" || echo "$(DB) already exists"

.PHONY: db-test-create
db-test-create: ## Create the throwaway database the API tests use
	@psql -d "$(ADMIN_URL)" -c "create database tack_test;" >/dev/null 2>&1 && echo "created tack_test" || echo "tack_test already exists"

.PHONY: db-migrate
db-migrate: ## Apply pending migrations
	go run ./cmd/tackserver migrate

.PHONY: db-rollback
db-rollback: ## Roll back one migration
	go run ./cmd/tackserver migrate --down

.PHONY: db-drop
db-drop: ## Drop the database, and everything in it
	@psql -d "$(ADMIN_URL)" -c "drop database if exists $(DB) with (force);" >/dev/null && echo "dropped $(DB)"

.PHONY: db-reset
db-reset: db-drop db-create db-migrate ## Drop, recreate, migrate

.PHONY: db-shell
db-shell: ## Open psql against the database
	psql -d "$(DATABASE_URL)"
