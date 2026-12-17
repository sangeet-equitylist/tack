# tack — build, test, and run tackserver.
#
# Same layout as cairn: every target is a thin wrapper over a command you could
# type yourself, one make/*.mk file per concern. Run `make help`.

SHELL := /bin/bash
.DEFAULT_GOAL := help

MODULE := github.com/equitylist/tack
BIN    := bin
WEB    := internal/web

# Stamped into the binary so a bug report names a build: yymmdd.hhmmss UTC,
# plus where it was built (client = a laptop, server = build-for-linux).
BUILD_TIME   := $(if $(BUILD_TIME),$(BUILD_TIME),$(shell date -u +%y%m%d.%H%M%S))
COMMIT       := $(if $(COMMIT),$(COMMIT),$(shell git describe --tags --always --dirty 2>/dev/null || echo unknown))
BUILD_ORIGIN ?= client
VERSION       = $(BUILD_TIME)_at_$(BUILD_ORIGIN)
LDFLAGS = -s -w \
	-X $(MODULE)/internal/serverd.Version=$(VERSION) \
	-X $(MODULE)/internal/serverd.Commit=$(COMMIT)

LINUX_ARCH     ?= amd64
MAX_FILE_LINES ?= 150

PGHOST       ?= localhost
PGPORT       ?= 5432
DB           ?= tack
DATABASE_URL ?= postgres://$(PGHOST):$(PGPORT)/$(DB)?sslmode=disable
ADMIN_URL    := postgres://$(PGHOST):$(PGPORT)/postgres?sslmode=disable
export DATABASE_URL

GO_FILES = $(shell find . -name '*.go' -not -path './.git/*' -not -path './$(BIN)/*' -not -path '*/node_modules/*')

include make/help.mk
include make/build.mk
include make/ui.mk
include make/test.mk
include make/check.mk
include make/db.mk
include make/run.mk
include make/clean.mk
