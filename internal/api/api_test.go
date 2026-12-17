package api

import (
	"net/url"
	"testing"
)

const pr1 = "https://pr-1.equitylist.co"

func TestPageCommentLifecycle(t *testing.T) {
	h := newHarness(t)
	var c commentJSON
	if code := h.do("POST", "/api/comments", page("VR-EQL", pr1), newComment(pr1+"/company/x/employees?page=1#vr=old", "Priya (QA)"), &c); code != 201 {
		t.Fatalf("create: %d", code)
	}
	if c.URLKey != pr1+"/company/x/employees" || c.FullURL != pr1+"/company/x/employees?page=1" || c.Origin != pr1 {
		t.Errorf("keys: %+v", c)
	}
	if c.Replies == nil {
		t.Error("a new comment must carry replies: [] (the overlay maps over it)")
	}
	if c.AuthorName != "Priya (QA)" || c.Anchor["tag"] != "tr" || c.Anchor["injected"] != nil {
		t.Errorf("author/anchor: %q %v", c.AuthorName, c.Anchor)
	}

	var list struct{ Items []commentJSON }
	q := "/api/comments?page_url=" + url.QueryEscape(pr1+"/company/x/employees?page=2")
	if h.do("GET", q, page("VR-EQL", pr1), nil, &list); len(list.Items) != 1 {
		t.Fatalf("same page, other query: %d items", len(list.Items))
	}
	q2 := "/api/comments?page_url=" + url.QueryEscape("https://pr-2.equitylist.co/company/x/employees")
	if h.do("GET", q2, page("VR-EQL", "https://pr-2.equitylist.co"), nil, &list); len(list.Items) != 0 {
		t.Errorf("another environment saw pr-1's comment")
	}

	var replied commentJSON
	h.do("POST", "/api/comments/"+c.ID+"/replies", page("VR-EQL", pr1), map[string]string{"body": "Fixed", "author_name": "Arjun"}, &replied)
	if len(replied.Replies) != 1 || replied.Replies[0].AuthorName != "Arjun" {
		t.Errorf("reply: %+v", replied.Replies)
	}

	var resolved commentJSON
	h.do("PATCH", "/api/comments/"+c.ID, page("VR-EQL", pr1), map[string]string{"status": "resolved", "author_name": "Arjun"}, &resolved)
	if resolved.Status != "resolved" || resolved.ResolvedAt == nil || resolved.ResolvedBy == nil || *resolved.ResolvedBy != "Arjun" {
		t.Errorf("resolve: %+v", resolved)
	}
	var reopened commentJSON
	h.do("PATCH", "/api/comments/"+c.ID, page("VR-EQL", pr1), map[string]any{"status": "open", "assignee": "Priya"}, &reopened)
	if reopened.ResolvedAt != nil || reopened.ResolvedBy != nil || reopened.Assignee == nil || *reopened.Assignee != "Priya" {
		t.Errorf("reopen: %+v", reopened)
	}
}

func TestPageGuards(t *testing.T) {
	h := newHarness(t)
	body := newComment(pr1+"/x", "Priya")
	cases := []struct {
		name    string
		headers map[string]string
		body    any
		want    int
	}{
		{"no key", map[string]string{"Origin": pr1}, body, 401},
		{"unknown key", page("VR-NOPE", pr1), body, 401},
		{"foreign origin", page("VR-EQL", "https://evilequitylist.co"), body, 403},
		{"other project's origin", page("VR-OTHER", pr1), body, 403},
		{"paused project", page("VR-PAUSED", pr1), body, 503},
		{"no origin, not same-origin", map[string]string{ProjectHeader: "VR-EQL"}, body, 403},
		{"missing author", page("VR-EQL", pr1), map[string]any{"url": pr1 + "/x", "body": "x", "anchor": body["anchor"]}, 400},
		{"url on another origin", page("VR-EQL", pr1), newComment("https://pr-2.equitylist.co/x", "P"), 400},
		{"javascript url", page("VR-EQL", pr1), newComment("javascript:alert(1)", "P"), 400},
	}
	for _, tc := range cases {
		if got := h.do("POST", "/api/comments", tc.headers, tc.body, nil); got != tc.want {
			t.Errorf("%s: got %d, want %d", tc.name, got, tc.want)
		}
	}
	if got := h.do("GET", "/api/comments/not-a-uuid", page("VR-EQL", pr1), nil, nil); got != 404 {
		t.Errorf("bad id: %d", got)
	}

	// Project isolation: VR-OTHER cannot read a VR-EQL comment by id.
	var c commentJSON
	h.do("POST", "/api/comments", page("VR-EQL", pr1), body, &c)
	if got := h.do("GET", "/api/comments/"+c.ID, page("VR-OTHER", "https://other.example.com"), nil, nil); got != 404 {
		t.Errorf("cross-project read: %d", got)
	}
}

func TestPreflight(t *testing.T) {
	h := newHarness(t)
	allowed := h.preflight(pr1)
	refused := h.preflight("https://evil.example")
	if allowed != pr1 || refused != "" {
		t.Errorf("allow-origin: listed=%q refused=%q", allowed, refused)
	}
}

func TestInbox(t *testing.T) {
	h := newHarness(t)
	if got := h.do("GET", "/inbox/api/comments", nil, nil, nil); got != 401 {
		t.Fatalf("no IAP identity: %d", got)
	}
	var c commentJSON
	h.do("POST", "/api/comments", page("VR-EQL", pr1), newComment(pr1+"/x", "Priya"), &c)
	h.do("POST", "/api/comments", page("VR-OTHER", "https://other.example.com"), newComment("https://other.example.com/y", "Sam"), nil)

	me := map[string]string{"X-Test-Inbox": "lead@equitylist.co", "Content-Type": "application/json"}
	var list struct{ Items []commentJSON }
	if h.do("GET", "/inbox/api/comments", me, nil, &list); len(list.Items) != 2 {
		t.Errorf("all projects: %d items", len(list.Items))
	}
	if h.do("GET", "/inbox/api/comments?project=VR-EQL&origin="+url.QueryEscape(pr1), me, nil, &list); len(list.Items) != 1 {
		t.Errorf("one project, one environment: %d items", len(list.Items))
	}
	var envs struct{ Items []struct{ Origin string } }
	if h.do("GET", "/inbox/api/environments?project=VR-EQL", me, nil, &envs); len(envs.Items) != 1 || envs.Items[0].Origin != pr1 {
		t.Errorf("environments: %+v", envs.Items)
	}
	var replied, resolved commentJSON
	h.do("POST", "/inbox/api/comments/"+c.ID+"/replies", me, map[string]string{"body": "On it", "author_name": "spoofed"}, &replied)
	if len(replied.Replies) != 1 || replied.Replies[0].AuthorName != "lead@equitylist.co" {
		t.Errorf("inbox reply author: %+v", replied.Replies)
	}
	h.do("PATCH", "/inbox/api/comments/"+c.ID, me, map[string]string{"status": "resolved"}, &resolved)
	if resolved.ResolvedBy == nil || *resolved.ResolvedBy != "lead@equitylist.co" {
		t.Errorf("resolved_by: %v", resolved.ResolvedBy)
	}
}
