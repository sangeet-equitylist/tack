package api

import (
	"net/url"
	"testing"
)

func TestInboxDeleteEnvironment(t *testing.T) {
	h := newHarness(t)
	other := "https://pr-2.preview.equitylist.co"
	var c commentJSON
	h.do("POST", "/api/comments", page("VR-EQL", pr1), newComment(pr1+"/x", "Priya"), &c)
	h.do("POST", "/api/comments/"+c.ID+"/replies", page("VR-EQL", pr1), map[string]string{"body": "same", "author_name": "Arjun"}, nil)
	h.do("POST", "/api/comments", page("VR-EQL", other), newComment(other+"/y", "Sam"), nil)

	body := func(confirm string) map[string]string { return map[string]string{"origin": pr1, "confirm": confirm} }
	if got := h.do("DELETE", "/inbox/api/environments", nil, body(envName(pr1)), nil); got != 401 {
		t.Fatalf("without IAP identity: %d", got)
	}
	me := map[string]string{"X-Test-Inbox": "lead@equitylist.co", "Content-Type": "application/json"}
	for _, wrong := range []string{"", "pr", pr1, "PR-1"} {
		if got := h.do("DELETE", "/inbox/api/environments", me, body(wrong), nil); got != 400 {
			t.Errorf("confirm %q: %d, want 400", wrong, got)
		}
	}
	var out struct{ Deleted int }
	if got := h.do("DELETE", "/inbox/api/environments", me, body(envName(pr1)), &out); got != 200 || out.Deleted != 1 {
		t.Fatalf("delete: %d %+v", got, out)
	}
	var list struct{ Items []commentJSON }
	h.do("GET", "/inbox/api/comments?status=all&origin="+url.QueryEscape(pr1), me, nil, &list)
	if len(list.Items) != 0 {
		t.Errorf("comments left on %s: %d", pr1, len(list.Items))
	}
	h.do("GET", "/inbox/api/comments?status=all&origin="+url.QueryEscape(other), me, nil, &list)
	if len(list.Items) != 1 {
		t.Errorf("other environment touched: %d left", len(list.Items))
	}
}

func TestEnvName(t *testing.T) {
	for in, want := range map[string]string{
		"https://pr-4590.preview.equitylist.co": "pr-4590",
		"https://localhost:3102":                "localhost:3102",
		"http://localhost:3000":                 "localhost:3000",
	} {
		if got := envName(in); got != want {
			t.Errorf("envName(%q) = %q, want %q", in, got, want)
		}
	}
}
