##@ Test

.PHONY: test
test: test-go test-ts ## Run every test, Go and TypeScript

.PHONY: test-go
test-go: ## Run the Go tests (API tests need: make db-test-create)
	go test ./...

.PHONY: test-ts
test-ts: ## Run the overlay tests
	bun run --filter '@vr/overlay' test

.PHONY: cover
cover: ## Report total statement coverage
	@go test ./... -coverpkg=./internal/... -coverprofile=coverage.out >/dev/null
	@go tool cover -func=coverage.out | tail -1
