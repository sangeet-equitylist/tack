// Package web serves the two things built from TypeScript and embedded in the
// binary: the inbox (a single-page app under /inbox/) and the overlay script.
//
// Both are copied here by `make ui`. The directories keep a .gitkeep so the Go
// build compiles before anything has been built — it then serves a message
// saying so instead of a blank page.
package web

import (
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var dist embed.FS

//go:embed all:sdk
var sdk embed.FS

// InboxPrefix is where the inbox is served.
const InboxPrefix = "/inbox/"

// Inbox serves the inbox app. Unknown paths get index.html, so a deep link
// reloads instead of 404ing.
func Inbox() http.Handler {
	files, _ := fs.Sub(dist, "dist")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean("/"+strings.TrimPrefix(r.URL.Path, InboxPrefix)), "/")
		body, err := fs.ReadFile(files, name)
		if name == "" || err != nil {
			name = "index.html"
			body, err = fs.ReadFile(files, name)
		}
		if err != nil {
			http.Error(w, "the inbox is not built into this binary: run `make ui`", http.StatusServiceUnavailable)
			return
		}
		if ct := mime.TypeByExtension(path.Ext(name)); ct != "" {
			w.Header().Set("Content-Type", ct)
		}
		if name == "index.html" {
			w.Header().Set("Cache-Control", "no-cache")
		} else {
			// Bun names built assets by content hash, so they never change.
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		_, _ = w.Write(body)
	})
}

// Overlay serves overlay.js, for apps that load it from this server rather
// than vendoring it, and shot.js, the screenshot library the overlay loads
// only when someone turns screenshots on. Revalidated on every load, so a
// deploy reaches pages at once.
func Overlay() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := path.Base(r.URL.Path)
		if name != "overlay.js" && name != "shot.js" {
			http.NotFound(w, r)
			return
		}
		body, err := fs.ReadFile(sdk, "sdk/"+name)
		if err != nil {
			http.Error(w, "the overlay is not built into this binary: run `make ui`", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		// Public code with no credentials in it; any page may load it.
		w.Header().Set("Access-Control-Allow-Origin", "*")
		_, _ = w.Write(body)
	})
}
