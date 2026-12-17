package api

import (
	"bytes"
	"io"
	"net/http"
	"testing"
)

var webp = append([]byte("RIFF\x10\x00\x00\x00WEBPVP8 "), make([]byte, 32)...)

func (h *harness) raw(method, path string, headers map[string]string, body []byte) (int, []byte) {
	h.t.Helper()
	req, _ := http.NewRequest(method, h.srv.URL+path, bytes.NewReader(body))
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, b
}

func TestScreenshot(t *testing.T) {
	h := newHarness(t)
	var c commentJSON
	h.do("POST", "/api/comments", page("VR-EQL", pr1), newComment(pr1+"/x", "Priya"), &c)
	put := func(key, origin string, body []byte) int {
		hd := page(key, origin)
		hd["Content-Type"] = "image/webp"
		code, _ := h.raw("PUT", "/api/comments/"+c.ID+"/screenshot", hd, body)
		return code
	}

	if got := put("VR-EQL", pr1, []byte("<svg onload=alert(1)>")); got != 415 {
		t.Errorf("not an image: %d, want 415", got)
	}
	if got := put("VR-EQL", pr1, append(webp, make([]byte, MaxShotBytes)...)); got != 413 {
		t.Errorf("too large: %d, want 413", got)
	}
	if got := put("VR-OTHER", "https://other.example.com", webp); got != 404 {
		t.Errorf("another project's comment: %d, want 404", got)
	}
	if got := put("VR-EQL", "https://evil.example", webp); got != 403 {
		t.Errorf("origin not allowed: %d, want 403", got)
	}
	if got := put("VR-EQL", pr1, webp); got != 201 {
		t.Fatalf("upload: %d, want 201", got)
	}
	if got := put("VR-EQL", pr1, webp); got != 409 {
		t.Errorf("second upload: %d, want 409", got)
	}

	var got commentJSON
	h.do("GET", "/api/comments/"+c.ID, page("VR-EQL", pr1), nil, &got)
	if !got.HasShot {
		t.Error("has_screenshot should be true")
	}
	if code, _ := h.raw("GET", "/inbox/api/comments/"+c.ID+"/screenshot", nil, nil); code != 401 {
		t.Errorf("screenshot without IAP: %d, want 401", code)
	}
	code, body := h.raw("GET", "/inbox/api/comments/"+c.ID+"/screenshot", map[string]string{"X-Test-Inbox": "lead@equitylist.co"}, nil)
	if code != 200 || !bytes.Equal(body, webp) {
		t.Errorf("inbox screenshot: %d, %d bytes", code, len(body))
	}
}

func TestImageType(t *testing.T) {
	for in, want := range map[string]string{
		"\x89PNG\r\n\x1a\nrest": "image/png",
		string(webp):            "image/webp",
		"\xFF\xD8\xFF\xE0rest":  "image/jpeg",
		"GIF89a":                "",
		"<html>":                "",
	} {
		if got := imageType([]byte(in)); got != want {
			t.Errorf("imageType(%q) = %q, want %q", in[:4], got, want)
		}
	}
}
