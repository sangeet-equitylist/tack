package api

import (
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/equitylist/tack/internal/origin"
)

var statuses = map[string]bool{"open": true, "in_progress": true, "resolved": true, "wontfix": true}

// anchor mirrors packages/overlay/src/anchor.ts. Decoding into it and encoding
// back drops anything else a client sent, so the stored JSON is only this.
type anchor struct {
	CSS     string   `json:"css"`
	XPath   string   `json:"xpath"`
	Tag     string   `json:"tag"`
	Classes []string `json:"classes"`
	Text    string   `json:"text"`
	Stable  bool     `json:"stable"`
	Rect    struct {
		X float64 `json:"x"`
		Y float64 `json:"y"`
		W float64 `json:"w"`
		H float64 `json:"h"`
	} `json:"rect"`
	Viewport struct {
		W float64 `json:"w"`
		H float64 `json:"h"`
	} `json:"viewport"`
}

func (a anchor) validate() error {
	switch {
	case a.CSS == "" || len(a.CSS) > 2000 || len(a.XPath) > 2000:
		return errors.New("anchor.css is required, and css/xpath must be under 2000 characters")
	case a.Tag == "" || len(a.Tag) > 50:
		return errors.New("anchor.tag is required")
	case utf8.RuneCountInString(a.Text) > 200 || len(a.Classes) > 50:
		return errors.New("anchor.text or anchor.classes is too long")
	}
	for _, c := range a.Classes {
		if len(c) > 200 {
			return errors.New("anchor.classes has an entry that is too long")
		}
	}
	return nil
}

type createInput struct {
	URL        string `json:"url"`
	Anchor     anchor `json:"anchor"`
	Body       string `json:"body"`
	AuthorName string `json:"author_name"`
}

type replyInput struct {
	Body       string `json:"body"`
	AuthorName string `json:"author_name"`
}

// patchInput: absent assignee leaves it alone, null clears it.
type patchInput struct {
	Status     *string         `json:"status"`
	Assignee   json.RawMessage `json:"assignee"`
	AuthorName string          `json:"author_name"`
}

// text trims and bounds a free-text field, returning "" when it is unusable.
func text(s string, maxRunes int) string {
	s = strings.TrimSpace(s)
	if s == "" || utf8.RuneCountInString(s) > maxRunes {
		return ""
	}
	return s
}

const (
	maxBodyRunes = 5000
	maxNameRunes = 40
)

// pageKey groups comments per page: origin + path, query and hash dropped,
// trailing slash ignored (except for the root).
func pageKey(rawURL string) (key, org string, ok bool) {
	org = origin.Of(rawURL)
	if org == "" || len(rawURL) > 4000 {
		return "", "", false
	}
	rest := strings.TrimPrefix(rawURL, org)
	if i := strings.IndexAny(rest, "?#"); i >= 0 {
		rest = rest[:i]
	}
	if len(rest) > 1 {
		rest = strings.TrimRight(rest, "/")
	}
	if rest == "" {
		rest = "/"
	}
	return org + rest, org, true
}

// withoutHash is the URL a deep link is built from.
func withoutHash(rawURL string) string {
	before, _, _ := strings.Cut(rawURL, "#")
	return before
}
