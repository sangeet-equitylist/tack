package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/equitylist/tack/internal/store"
)

// testDB is a throwaway database: `createdb tack_test`. The schema is
// dropped and rebuilt on every run. Skipped, not failed, when unreachable.
func testDB(t *testing.T) string {
	t.Helper()
	url := os.Getenv("TACK_TEST_DATABASE_URL")
	if url == "" {
		url = "postgres://localhost:5432/tack_test?sslmode=disable"
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Skipf("no test database (%v): createdb tack_test", err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, "drop schema public cascade; create schema public"); err != nil {
		t.Fatal(err)
	}
	return url
}

type harness struct {
	t   *testing.T
	srv *httptest.Server
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	url, ctx := testDB(t), context.Background()
	if err := store.Migrate(ctx, url); err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(ctx, url, 4)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	if _, err := db.SeedProjects(ctx, []store.Project{
		{Key: "VR-EQL", Name: "EquityList", Origins: []string{"https://*.equitylist.co"}},
		{Key: "VR-OTHER", Name: "Other", Origins: []string{"https://other.example.com"}},
		{Key: "VR-PAUSED", Name: "Paused", Origins: []string{"https://*.equitylist.co"}, Paused: true},
	}); err != nil {
		t.Fatal(err)
	}
	s := New(Options{Store: db, Identity: func(r *http.Request) (string, error) {
		if email := r.Header.Get("X-Test-Inbox"); email != "" {
			return email, nil
		}
		return "", errors.New("no IAP assertion")
	}})
	h := &harness{t: t, srv: httptest.NewServer(s.Handler())}
	t.Cleanup(h.srv.Close)
	return h
}

// do sends a request and decodes the JSON answer into out (when non-nil).
func (h *harness) do(method, path string, headers map[string]string, body any, out any) int {
	h.t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req, _ := http.NewRequest(method, h.srv.URL+path, &buf)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		_ = json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

func page(key, origin string) map[string]string {
	return map[string]string{ProjectHeader: key, "Origin": origin, "Content-Type": "application/json"}
}

func newComment(url, author string) map[string]any {
	return map[string]any{
		"url": url, "body": "Status badge contrast is too low", "author_name": author,
		"anchor": map[string]any{
			"css": "tbody > tr:nth-of-type(2)", "xpath": "/html/body/table/tbody/tr[2]", "tag": "tr",
			"classes": []string{}, "text": "Alan Kay Terminated", "stable": false,
			"rect": map[string]float64{"x": 0, "y": 100, "w": 800, "h": 60}, "viewport": map[string]float64{"w": 1440, "h": 900},
			"injected": "dropped",
		},
	}
}

type commentJSON struct {
	ID         string         `json:"id"`
	URLKey     string         `json:"url_key"`
	FullURL    string         `json:"full_url"`
	Origin     string         `json:"origin"`
	Status     string         `json:"status"`
	AuthorName string         `json:"author_name"`
	ResolvedBy *string        `json:"resolved_by"`
	ResolvedAt *string        `json:"resolved_at"`
	Anchor     map[string]any `json:"anchor"`
	HasShot    bool           `json:"has_screenshot"`
	Replies    []struct {
		AuthorName string `json:"author_name"`
	} `json:"replies"`
}

// preflight returns the Access-Control-Allow-Origin a browser would get.
func (h *harness) preflight(origin string) string {
	h.t.Helper()
	req, _ := http.NewRequest("OPTIONS", h.srv.URL+"/api/comments", nil)
	req.Header.Set("Origin", origin)
	req.Header.Set("Access-Control-Request-Method", "POST")
	req.Header.Set("Access-Control-Request-Headers", "content-type, x-tack-project")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	res.Body.Close()
	return res.Header.Get("Access-Control-Allow-Origin")
}
