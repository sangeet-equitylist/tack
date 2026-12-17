package api

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/equitylist/tack/internal/origin"
	"github.com/equitylist/tack/internal/store"
)

// ProjectHeader names the project a page request is for.
const ProjectHeader = "X-Tack-Project"

type ctxKey int

const projectKey ctxKey = 0

func projectOf(r *http.Request) store.Project { return r.Context().Value(projectKey).(store.Project) }

// pageProject resolves the claimed project and enforces everything that
// depends on it, cheapest first: exists, not paused, origin is one of its own.
//
// ponytail: no rate limit — the routes serve internal preview environments.
// Add a per-project limit (cairn's ingest_limits.go) if a key is ever abused.
// Origin checks are browser-enforced; a script can fake them, which is
// acceptable for an internal tool and is why nothing here is a secret.
func (s *Server) pageProject(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := r.Header.Get(ProjectHeader)
		if key == "" {
			writeError(w, http.StatusUnauthorized, "missing "+ProjectHeader+" header")
			return
		}
		p, ok := s.projects.byKey(r.Context(), key)
		if !ok {
			writeError(w, http.StatusUnauthorized, "unknown project")
			return
		}
		if s.Paused() || p.Paused {
			writeError(w, http.StatusServiceUnavailable, "review is paused for this project")
			return
		}
		o := r.Header.Get("Origin")
		if (o == "" && !sameOriginRequest(r)) || (o != "" && !origin.Match(p.Origins, o)) {
			writeError(w, http.StatusForbidden, "this site is not allowed for this review project")
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), projectKey, p)))
	})
}

func (s *Server) pageList(w http.ResponseWriter, r *http.Request) {
	key, _, ok := pageKey(r.URL.Query().Get("page_url"))
	if !ok {
		writeError(w, http.StatusBadRequest, "page_url must be an absolute http(s) URL")
		return
	}
	list, err := s.Store.Comments(r.Context(), store.Filter{ProjectID: projectOf(r).ID, URLKey: key})
	storeResult(w, http.StatusOK, map[string]any{"items": list}, err)
}

func (s *Server) pageCreate(w http.ResponseWriter, r *http.Request) {
	var in createInput
	if !readJSON(w, r, &in) {
		return
	}
	key, org, ok := pageKey(in.URL)
	body, author := text(in.Body, maxBodyRunes), text(in.AuthorName, maxNameRunes)
	switch {
	case !ok:
		writeError(w, http.StatusBadRequest, "url must be an absolute http(s) URL")
		return
	case body == "" || author == "":
		writeError(w, http.StatusBadRequest, "body (up to 5000 characters) and author_name (up to 40) are required")
		return
	case r.Header.Get("Origin") != "" && org != r.Header.Get("Origin"):
		// The environment label comes from the URL; it must be the page posting.
		writeError(w, http.StatusBadRequest, "url must be on the page's own origin")
		return
	}
	if err := in.Anchor.validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	anchorJSON, _ := json.Marshal(in.Anchor)
	c, err := s.Store.CreateComment(r.Context(), store.NewComment{
		ProjectID: projectOf(r).ID, URLKey: key, FullURL: withoutHash(in.URL), Origin: org,
		Anchor: anchorJSON, Body: body, AuthorName: author, UserAgent: r.UserAgent(),
	})
	storeResult(w, http.StatusCreated, c, err)
}

func (s *Server) pageGet(w http.ResponseWriter, r *http.Request) {
	id, ok := commentID(w, r)
	if !ok {
		return
	}
	c, err := s.Store.Comment(r.Context(), id, projectOf(r).ID)
	storeResult(w, http.StatusOK, c, err)
}

func (s *Server) pagePatch(w http.ResponseWriter, r *http.Request) {
	var in patchInput
	if !readJSON(w, r, &in) {
		return
	}
	s.patch(w, r, in, projectOf(r).ID, text(in.AuthorName, maxNameRunes))
}

func (s *Server) pageReply(w http.ResponseWriter, r *http.Request) {
	var in replyInput
	if !readJSON(w, r, &in) {
		return
	}
	s.reply(w, r, projectOf(r).ID, text(in.AuthorName, maxNameRunes), in.Body)
}
