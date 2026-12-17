// Package serverd wires tackserver together: configuration, store, API,
// logging and graceful shutdown. It lives here rather than under cmd/ so it
// can be tested.
package serverd

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/equitylist/tack/internal/api"
	"github.com/equitylist/tack/internal/config"
	"github.com/equitylist/tack/internal/iap"
	"github.com/equitylist/tack/internal/store"
	"github.com/equitylist/tack/internal/web"
)

// Serve runs tackserver until the context is cancelled.
func Serve(ctx context.Context, cfg config.Config, stdout io.Writer) error {
	setupLogging(cfg.Log, stdout)
	url := cfg.Database.ConnectionURL()
	if cfg.Database.Migrate {
		if err := store.Migrate(ctx, url); err != nil {
			return err
		}
		fmt.Fprintln(stdout, "migrations applied")
	}
	db, err := store.Open(ctx, url, cfg.Database.MaxConns)
	if err != nil {
		return err
	}
	defer db.Close()

	created, err := db.SeedProjects(ctx, projects(cfg.Projects))
	if err != nil {
		return err
	}
	for _, key := range created {
		fmt.Fprintf(stdout, "created project %s from the config file\n", key)
	}

	srv := &http.Server{
		Addr: cfg.Server.Addr,
		Handler: api.New(api.Options{
			Store: db, Identity: identity(cfg), Inbox: web.Inbox(), Overlay: web.Overlay(),
			Paused: func() bool { return cfg.Paused }, Version: describe(),
		}).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	return run(ctx, srv, cfg, stdout)
}

// identity is how the inbox learns who is asking.
func identity(cfg config.Config) func(*http.Request) (string, error) {
	if cfg.Inbox.DevEmail != "" {
		// Refused in production by Validate.
		email := cfg.Inbox.DevEmail
		return func(*http.Request) (string, error) { return email, nil }
	}
	if cfg.Inbox.IAPAudience == "" {
		return func(*http.Request) (string, error) {
			return "", errors.New("inbox.iapAudience is not set, so no one can be verified")
		}
	}
	v := &iap.Verifier{Audience: cfg.Inbox.IAPAudience, Keys: &iap.JWKS{}}
	return v.Identity
}

func projects(in []config.Project) []store.Project {
	out := make([]store.Project, len(in))
	for i, p := range in {
		out[i] = store.Project{Key: p.Key, Name: p.Name, Origins: p.Origins, Paused: p.Paused}
	}
	return out
}

func run(ctx context.Context, srv *http.Server, cfg config.Config, stdout io.Writer) error {
	errCh := make(chan error, 1)
	go func() {
		fmt.Fprintf(stdout, "tackserver listening on %s\n", cfg.Server.URL())
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
			return
		}
		errCh <- nil
	}()
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	// A fresh context: the one that triggered shutdown is already cancelled,
	// and in-flight requests still deserve their grace period.
	grace := cfg.Server.ShutdownGrace.Std()
	if grace <= 0 {
		grace = 15 * time.Second
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), grace)
	defer cancel()
	fmt.Fprintln(stdout, "shutting down")
	return srv.Shutdown(shutdownCtx)
}

func setupLogging(cfg config.Log, stdout io.Writer) {
	level := map[string]slog.Level{"debug": slog.LevelDebug, "info": slog.LevelInfo,
		"warn": slog.LevelWarn, "error": slog.LevelError}[cfg.Level]
	opts := &slog.HandlerOptions{Level: level}
	var h slog.Handler = slog.NewTextHandler(stdout, opts)
	if cfg.Format == "json" {
		h = slog.NewJSONHandler(stdout, opts)
	}
	if stdout == nil {
		h = slog.NewTextHandler(os.Stderr, opts)
	}
	slog.SetDefault(slog.New(h))
}
