##@ Checks

.PHONY: check
check: fmt-check vet lint-size typecheck test ## Everything CI should run

.PHONY: fmt
fmt: ## Format Go source
	gofmt -w .

.PHONY: fmt-check
fmt-check: ## Fail if any Go file is unformatted
	@out=$$(gofmt -l $(GO_FILES)); if [ -n "$$out" ]; then echo "unformatted:"; echo "$$out"; exit 1; fi

.PHONY: vet
vet: ## go vet
	go vet ./...

.PHONY: lint-size
lint-size: ## Fail on any Go file over the line guideline
	@over=$$(wc -l $(GO_FILES) | awk -v max=$(MAX_FILE_LINES) '$$1>max && $$2!="total" {print "  " $$2 " (" $$1 " lines)"}'); \
	if [ -n "$$over" ]; then echo "over the $(MAX_FILE_LINES)-line guideline:"; echo "$$over"; exit 1; fi

.PHONY: typecheck
typecheck: ## Typecheck the overlay and the inbox
	bunx tsc -p packages/overlay && bunx tsc -p apps/dashboard

.PHONY: tidy
tidy: ## Tidy go.mod
	go mod tidy
