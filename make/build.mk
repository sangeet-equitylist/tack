##@ Build

.PHONY: build
build: ui ## Build tackserver into bin/, with the inbox and overlay embedded
	@mkdir -p $(BIN)
	go build -trimpath -ldflags "$(LDFLAGS)" -o $(BIN)/tackserver ./cmd/tackserver

.PHONY: build-go
build-go: ## Build tackserver without rebuilding the TypeScript
	@mkdir -p $(BIN)
	go build -trimpath -ldflags "$(LDFLAGS)" -o $(BIN)/tackserver ./cmd/tackserver

.PHONY: build-for-linux
build-for-linux: BUILD_ORIGIN := server
build-for-linux: ui ## Cross-compile tackserver for a Linux server
	@mkdir -p $(BIN)
	@# CGO off so the result runs on any Linux: pgx is pure Go, the UI is embedded.
	CGO_ENABLED=0 GOOS=linux GOARCH=$(LINUX_ARCH) \
		go build -trimpath -ldflags "$(LDFLAGS)" -o $(BIN)/tackserver-linux-$(LINUX_ARCH) ./cmd/tackserver
	@cd $(BIN) && shasum -a 256 tackserver-linux-$(LINUX_ARCH) > tackserver-linux-$(LINUX_ARCH).sha256
	@echo "built $(BIN)/tackserver-linux-$(LINUX_ARCH) ($(VERSION))"
