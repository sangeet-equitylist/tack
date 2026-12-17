// Package api is tackserver's HTTP surface: page routes the overlay calls
// cross-origin, and inbox routes behind IAP.
package api

import (
	"context"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/equitylist/tack/internal/store"
)

// Options are the server's dependencies.
type Options struct {
	Store *store.Store
	// Identity returns the inbox user's email, or an error that becomes a 401.
	// In production this verifies the IAP assertion.
	Identity func(*http.Request) (string, error)
	Inbox    http.Handler
	Overlay  http.Handler
	// Paused refuses every page write and read while true: the switch for
	// "something is wrong", with no app redeploy.
	Paused  func() bool
	Version string
}

// Server holds the dependencies the handlers need.
type Server struct {
	Options
	projects *projectCache
	started  time.Time
}

// New builds the server.
func New(opts Options) *Server {
	if opts.Paused == nil {
		opts.Paused = func() bool { return false }
	}
	return &Server{Options: opts, projects: newProjectCache(opts.Store), started: time.Now()}
}

// projectTTL bounds how long a pause or origin change made through the CLI
// takes to reach this process.
const projectTTL = 10 * time.Second

// projectCache keeps the (small) project table in memory: every page request
// and every preflight needs it, and a query each time buys nothing.
type projectCache struct {
	store *store.Store
	mu    sync.Mutex
	list  []store.Project
	at    time.Time
}

func newProjectCache(s *store.Store) *projectCache { return &projectCache{store: s} }

func (c *projectCache) all(ctx context.Context) []store.Project {
	c.mu.Lock()
	defer c.mu.Unlock()
	if time.Since(c.at) > projectTTL {
		c.refresh(ctx)
	}
	return c.list
}

func (c *projectCache) byKey(ctx context.Context, key string) (store.Project, bool) {
	for _, p := range c.all(ctx) {
		if p.Key == key {
			return p, true
		}
	}
	return store.Project{}, false
}

// refresh keeps the stale list on error: a database blink should not turn
// every page into "unknown project".
func (c *projectCache) refresh(ctx context.Context) {
	list, err := c.store.Projects(ctx)
	if err != nil {
		slog.Error("loading projects", "error", err)
		return
	}
	c.list, c.at = list, time.Now()
}
