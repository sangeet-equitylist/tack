package api

import (
	"encoding/json"
	"net/http"
	"regexp"

	"github.com/go-chi/chi/v5"

	"github.com/equitylist/tack/internal/store"
)

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// commentID reads {id}, answering 404 for anything that is not a UUID rather
// than letting Postgres reject it as a 500.
func commentID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := chi.URLParam(r, "id")
	if !uuidPattern.MatchString(id) {
		writeError(w, http.StatusNotFound, "no such comment")
		return "", false
	}
	return id, true
}

// patch is shared by the page and inbox routes; projectID "" means any
// project (inbox only), actor is who resolved it.
func (s *Server) patch(w http.ResponseWriter, r *http.Request, in patchInput, projectID, actor string) {
	id, ok := commentID(w, r)
	if !ok {
		return
	}
	p := store.Patch{Status: in.Status, Actor: actor}
	if in.Status != nil && !statuses[*in.Status] {
		writeError(w, http.StatusBadRequest, "status must be open, in_progress, resolved or wontfix")
		return
	}
	if len(in.Assignee) > 0 {
		p.SetAssignee = true
		var name *string
		if err := json.Unmarshal(in.Assignee, &name); err != nil {
			writeError(w, http.StatusBadRequest, "assignee must be a name or null")
			return
		}
		if name != nil {
			trimmed := text(*name, 254)
			if trimmed == "" {
				writeError(w, http.StatusBadRequest, "assignee must be a name or null")
				return
			}
			name = &trimmed
		}
		p.Assignee = name
	}
	if actor == "" {
		actor = "someone"
		p.Actor = actor
	}
	c, err := s.Store.PatchComment(r.Context(), id, projectID, p)
	storeResult(w, http.StatusOK, c, err)
}

func (s *Server) reply(w http.ResponseWriter, r *http.Request, projectID, author, rawBody string) {
	id, ok := commentID(w, r)
	if !ok {
		return
	}
	body := text(rawBody, maxBodyRunes)
	if body == "" || author == "" {
		writeError(w, http.StatusBadRequest, "body (up to 5000 characters) and author_name (up to 40) are required")
		return
	}
	c, err := s.Store.AddReply(r.Context(), id, projectID, author, body)
	storeResult(w, http.StatusCreated, c, err)
}
