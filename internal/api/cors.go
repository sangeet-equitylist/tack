package api

import (
	"net/http"
	"strconv"
	"time"

	"github.com/equitylist/tack/internal/origin"
)

const preflightMaxAge = 10 * time.Minute

// cors answers cross-origin page requests.
//
// The overlay runs on an app's domain and calls this server on another, with
// a custom header — so every call is preflighted, and the browser drops the
// real one unless the answer names the origin. Only origins some project
// lists get a header back, and never `*`.
//
// The preflight cannot say which project it is for (header values are not
// sent with it), so this is the coarse pass. pageProject checks the origin
// against the claimed project's own list.
func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		o := r.Header.Get("Origin")
		w.Header().Add("Vary", "Origin")
		if o != "" && s.originListed(r, o) {
			w.Header().Set("Access-Control-Allow-Origin", o)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Tack-Project")
			w.Header().Set("Access-Control-Max-Age", strconv.Itoa(int(preflightMaxAge.Seconds())))
		}
		if r.Method == http.MethodOptions {
			// A refused origin gets 204 with no allow header, which is what
			// makes the browser block the real request.
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) originListed(r *http.Request, o string) bool {
	for _, p := range s.projects.all(r.Context()) {
		if origin.Match(p.Origins, o) {
			return true
		}
	}
	return false
}

// sameOriginRequest reports whether the browser says the request came from
// this server's own pages. Sec-Fetch-Site is forbidden to script, so another
// site cannot claim it; it is the only acceptable stand-in for a missing
// Origin header.
func sameOriginRequest(r *http.Request) bool {
	switch r.Header.Get("Sec-Fetch-Site") {
	case "same-origin", "none":
		return true
	}
	return false
}
