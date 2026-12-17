// Command tackserver serves Tack: the comment API that the overlay
// calls from app pages, the triage inbox behind IAP, and the overlay script.
package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"github.com/equitylist/tack/internal/serverd"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	os.Exit(serverd.Execute(ctx, os.Args[1:], os.Stdout, os.Stderr))
}
