package api

import (
	"log/slog"
	"net/http"
	"strings"
)

// envName is how the inbox labels an origin: pr-4590.preview.equitylist.co
// reads as "pr-4590". The person deleting must type exactly that.
func envName(origin string) string {
	host := strings.TrimPrefix(strings.TrimPrefix(origin, "https://"), "http://")
	return strings.TrimSuffix(host, ".preview.equitylist.co")
}

type deleteEnvInput struct {
	Origin  string `json:"origin"`
	Confirm string `json:"confirm"`
}

// inboxDeleteEnvironment clears every comment and reply on one environment.
// The typed confirmation is checked here too, so a stray request cannot do it.
func (s *Server) inboxDeleteEnvironment(w http.ResponseWriter, r *http.Request) {
	id, ok := s.projectID(w, r)
	if !ok {
		return
	}
	var in deleteEnvInput
	if !readJSON(w, r, &in) {
		return
	}
	if in.Origin == "" || in.Confirm != envName(in.Origin) {
		writeError(w, http.StatusBadRequest, "type the environment name exactly to confirm")
		return
	}
	n, err := s.Store.DeleteEnvironment(r.Context(), id, in.Origin)
	if err != nil {
		storeResult(w, http.StatusOK, nil, err)
		return
	}
	slog.Info("environment cleared", "origin", in.Origin, "comments", n, "by", userOf(r))
	writeJSON(w, http.StatusOK, map[string]int64{"deleted": n})
}
