##@ Housekeeping

.PHONY: clean
clean: ## Remove build output and coverage (keeps the embed placeholders)
	rm -rf $(BIN) coverage.out packages/overlay/dist
	find $(WEB)/dist $(WEB)/sdk -mindepth 1 ! -name .gitkeep -delete
