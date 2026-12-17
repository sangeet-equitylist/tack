##@ Help

.PHONY: help
help: ## Show this help
	@awk 'BEGIN {FS = ":.*##"; printf "\ntack — make <target>\n"} \
		/^[a-zA-Z0-9_-]+:.*?##/ { printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2 } \
		/^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) }' $(MAKEFILE_LIST)
	@echo

.PHONY: vars
vars: ## Show the resolved make variables
	@printf '  %-14s %s\n' VERSION "$(VERSION)" DB "$(DB)" DATABASE_URL "$(DATABASE_URL)"
