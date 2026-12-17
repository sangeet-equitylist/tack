package api

import (
	"bytes"
	"errors"
	"io"
	"net/http"

	"github.com/equitylist/tack/internal/store"
)

// MaxShotBytes bounds one screenshot. A viewport as WebP is ~60–300 KB.
const MaxShotBytes = 2 << 20

// imageType names the image by its first bytes, never by what the client
// claims, so only real PNG, WebP or JPEG is ever stored or served.
func imageType(b []byte) string {
	switch {
	case bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")):
		return "image/png"
	case len(b) > 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		return "image/webp"
	case bytes.HasPrefix(b, []byte{0xFF, 0xD8, 0xFF}):
		return "image/jpeg"
	}
	return ""
}

// pageScreenshot attaches the screenshot taken when the comment was made.
// Same guards as every page route (project key, origin), plus: one per
// comment, only within store.AttachWindow of its creation, real images only.
func (s *Server) pageScreenshot(w http.ResponseWriter, r *http.Request) {
	id, ok := commentID(w, r)
	if !ok {
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxShotBytes))
	if err != nil {
		writeError(w, http.StatusRequestEntityTooLarge, "screenshot is larger than 2 MB")
		return
	}
	ct := imageType(data)
	if ct == "" {
		writeError(w, http.StatusUnsupportedMediaType, "screenshot must be a PNG, WebP or JPEG image")
		return
	}
	switch err := s.Store.SaveScreenshot(r.Context(), id, projectOf(r).ID, ct, data); {
	case errors.Is(err, store.ErrExists):
		writeError(w, http.StatusConflict, "this comment already has a screenshot")
	case err != nil:
		storeResult(w, 0, nil, err)
	default:
		w.WriteHeader(http.StatusCreated)
	}
}

// inboxScreenshot serves a screenshot to the inbox (behind IAP) only.
func (s *Server) inboxScreenshot(w http.ResponseWriter, r *http.Request) {
	id, ok := commentID(w, r)
	if !ok {
		return
	}
	sh, err := s.Store.Screenshot(r.Context(), id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "no screenshot")
			return
		}
		storeResult(w, 0, nil, err)
		return
	}
	w.Header().Set("Content-Type", sh.ContentType)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(sh.Bytes)
}
