package api

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/equitylist/tack/internal/web"
)

// Handler returns the routed handler.
//
// Two groups with different protection, on one port:
//
//	/api/*, /overlay.js   public: called cross-origin by pages, guarded by
//	                      project key + origin allowlist
//	/inbox/*              behind IAP at the load balancer, and verified again
//	                      here from the signed assertion
//
// IAP cannot sit in front of the page routes: it answers a CORS preflight with
// a login redirect, and a page's fetch cannot follow that.
func (s *Server) Handler() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.Recoverer, middleware.Timeout(30*time.Second))

	r.Get("/api/health", s.health)

	r.Group(func(page chi.Router) {
		page.Use(s.cors)
		// Preflights are answered by cors and never reach a handler.
		for _, p := range []string{"/api/comments", "/api/comments/{id}", "/api/comments/{id}/replies", "/api/comments/{id}/screenshot"} {
			page.Options(p, func(http.ResponseWriter, *http.Request) {})
		}
		page.Group(func(page chi.Router) {
			page.Use(s.pageProject)
			page.Get("/api/comments", s.pageList)
			page.Post("/api/comments", s.pageCreate)
			page.Get("/api/comments/{id}", s.pageGet)
			page.Patch("/api/comments/{id}", s.pagePatch)
			page.Post("/api/comments/{id}/replies", s.pageReply)
			page.Put("/api/comments/{id}/screenshot", s.pageScreenshot)
		})
	})

	r.Group(func(inbox chi.Router) {
		inbox.Use(s.inboxUser)
		inbox.Get("/inbox/api/me", s.inboxMe)
		inbox.Get("/inbox/api/projects", s.inboxProjects)
		inbox.Get("/inbox/api/environments", s.inboxEnvironments)
		inbox.Delete("/inbox/api/environments", s.inboxDeleteEnvironment)
		inbox.Get("/inbox/api/comments", s.inboxList)
		inbox.Get("/inbox/api/comments/{id}", s.inboxGet)
		inbox.Patch("/inbox/api/comments/{id}", s.inboxPatch)
		inbox.Post("/inbox/api/comments/{id}/replies", s.inboxReply)
		inbox.Get("/inbox/api/comments/{id}/screenshot", s.inboxScreenshot)
	})

	if s.Overlay != nil {
		r.Get("/overlay.js", s.Overlay.ServeHTTP)
		// Under /api/ because that is what the load balancer leaves outside IAP.
		r.Get("/api/shot.js", s.Overlay.ServeHTTP)
	}
	if s.Inbox != nil {
		r.Get(web.InboxPrefix+"*", s.Inbox.ServeHTTP)
	}
	r.Get("/", http.RedirectHandler(web.InboxPrefix, http.StatusFound).ServeHTTP)
	r.Get("/inbox", http.RedirectHandler(web.InboxPrefix, http.StatusMovedPermanently).ServeHTTP)

	r.NotFound(func(w http.ResponseWriter, _ *http.Request) { writeError(w, http.StatusNotFound, "no such endpoint") })
	r.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	})
	return r
}

// health is what a load balancer polls. It does not touch the database: a
// check that fails when Postgres blinks takes the service out for something
// it could have survived.
func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok", "version": s.Version, "uptimeSeconds": int64(time.Since(s.started) / time.Second),
	})
}
