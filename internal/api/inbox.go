package api

import (
	"context"
	"net/http"
	"strconv"

	"github.com/equitylist/tack/internal/store"
)

const userKey ctxKey = 1

func userOf(r *http.Request) string { return r.Context().Value(userKey).(string) }

// inboxUser requires a verified inbox identity (the IAP assertion).
func (s *Server) inboxUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.Identity == nil {
			writeError(w, http.StatusUnauthorized, "the inbox has no identity check configured")
			return
		}
		email, err := s.Identity(r)
		if err != nil {
			writeError(w, http.StatusUnauthorized, err.Error())
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), userKey, email)))
	})
}

func (s *Server) inboxMe(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"email": userOf(r)})
}

func (s *Server) inboxProjects(w http.ResponseWriter, r *http.Request) {
	list, err := s.Store.Projects(r.Context())
	storeResult(w, http.StatusOK, map[string]any{"items": list}, err)
}

// projectID resolves ?project=<key>; "" means every project.
func (s *Server) projectID(w http.ResponseWriter, r *http.Request) (string, bool) {
	key := r.URL.Query().Get("project")
	if key == "" {
		return "", true
	}
	p, err := s.Store.ProjectByKey(r.Context(), key)
	if err != nil {
		writeError(w, http.StatusBadRequest, "unknown project")
		return "", false
	}
	return p.ID, true
}

func (s *Server) inboxEnvironments(w http.ResponseWriter, r *http.Request) {
	id, ok := s.projectID(w, r)
	if !ok {
		return
	}
	list, err := s.Store.Environments(r.Context(), id)
	storeResult(w, http.StatusOK, map[string]any{"items": list}, err)
}

func (s *Server) inboxList(w http.ResponseWriter, r *http.Request) {
	id, ok := s.projectID(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	f := store.Filter{
		ProjectID: id, Origin: q.Get("origin"), Author: q.Get("author"), Assignee: q.Get("assignee"),
		URLContains: q.Get("url"), Text: q.Get("q"), NewestFirst: true,
	}
	f.Limit, _ = strconv.Atoi(q.Get("limit"))
	f.Offset, _ = strconv.Atoi(q.Get("offset"))
	switch q.Get("status") {
	case "", "open":
		f.Statuses = []string{"open", "in_progress"}
	case "done":
		f.Statuses = []string{"resolved", "wontfix"}
	case "all":
	default:
		if !statuses[q.Get("status")] {
			writeError(w, http.StatusBadRequest, "status must be open, done, all, or a single status")
			return
		}
		f.Statuses = []string{q.Get("status")}
	}
	list, err := s.Store.Comments(r.Context(), f)
	storeResult(w, http.StatusOK, map[string]any{"items": list}, err)
}

func (s *Server) inboxGet(w http.ResponseWriter, r *http.Request) {
	id, ok := commentID(w, r)
	if !ok {
		return
	}
	c, err := s.Store.Comment(r.Context(), id, "")
	storeResult(w, http.StatusOK, c, err)
}

// Inbox actions are recorded under the verified email, not a typed alias.
func (s *Server) inboxPatch(w http.ResponseWriter, r *http.Request) {
	var in patchInput
	if !readJSON(w, r, &in) {
		return
	}
	s.patch(w, r, in, "", userOf(r))
}

func (s *Server) inboxReply(w http.ResponseWriter, r *http.Request) {
	var in replyInput
	if !readJSON(w, r, &in) {
		return
	}
	s.reply(w, r, "", userOf(r), in.Body)
}
