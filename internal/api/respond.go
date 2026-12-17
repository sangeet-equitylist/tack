package api

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/equitylist/tack/internal/store"
)

// maxBody caps a request: a comment with its anchor is a few KB.
const maxBody = 64 << 10

// errorBody is the one error shape every endpoint returns.
type errorBody struct {
	Error struct {
		Message string `json:"message"`
	} `json:"error"`
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(body); err != nil {
		slog.Error("writing a response", "error", err)
	}
}

func writeError(w http.ResponseWriter, status int, message string) {
	var body errorBody
	body.Error.Message = message
	writeJSON(w, status, body)
}

// readJSON decodes a bounded body, answering 400 itself on failure.
func readJSON(w http.ResponseWriter, r *http.Request, into any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(into); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return false
	}
	return true
}

// storeResult writes a store result: 404 for not found, 500 (logged, not
// echoed) for anything else.
func storeResult(w http.ResponseWriter, status int, v any, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "no such comment")
	case err != nil:
		slog.Error("store", "error", err)
		writeError(w, http.StatusInternalServerError, "internal error")
	default:
		writeJSON(w, status, v)
	}
}
