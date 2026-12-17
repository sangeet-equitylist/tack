// Package origin matches a browser's Origin header against an allowlist.
//
// An entry is scheme://host[:port] — exactly what a browser sends — or
// scheme://*.domain[:port], which admits any subdomain of domain at any depth.
// The wildcard exists for PR preview environments: each one gets a fresh
// subdomain, and registering every one by hand is the step that gets skipped.
package origin

import (
	"fmt"
	"strings"
)

type parts struct {
	scheme, host, port string
}

// split reads scheme://host[:port] and nothing more: no path, no query, no
// credentials, because none of those ever appear in an Origin header and an
// entry carrying one could never match anything.
func split(s string) (parts, bool) {
	scheme, rest, found := strings.Cut(s, "://")
	if !found || (scheme != "http" && scheme != "https") {
		return parts{}, false
	}
	if rest == "" || strings.ContainsAny(rest, "/?#@ \t") {
		return parts{}, false
	}
	host, port := rest, ""
	if i := strings.LastIndexByte(rest, ':'); i >= 0 {
		host, port = rest[:i], rest[i+1:]
		if port == "" || strings.Trim(port, "0123456789") != "" {
			return parts{}, false
		}
	}
	if host == "" {
		return parts{}, false
	}
	return parts{scheme, strings.ToLower(host), port}, true
}

// hostChars is what a real hostname is made of. An Origin with anything else
// in it is not one a browser produced.
func hostChars(h string) bool {
	return h != "" && strings.Trim(h, "abcdefghijklmnopqrstuvwxyz0123456789.-") == ""
}

// Valid explains why an allowlist entry could never match, or returns nil.
func Valid(entry string) error {
	p, ok := split(entry)
	if !ok {
		return fmt.Errorf("origin %q must be scheme://host[:port], with no path or trailing slash", entry)
	}
	if !strings.Contains(p.host, "*") {
		if !hostChars(p.host) {
			return fmt.Errorf("origin %q has an invalid host", entry)
		}
		return nil
	}
	suffix, isWild := strings.CutPrefix(p.host, "*.")
	if !isWild || !hostChars(suffix) || !strings.Contains(suffix, ".") {
		// *.co would admit half the internet; require a registrable domain.
		return fmt.Errorf("origin %q: a wildcard must be a leading *. on a domain like example.com", entry)
	}
	return nil
}

// Match reports whether origin is admitted by any entry in allowed.
func Match(allowed []string, origin string) bool {
	o, ok := split(origin)
	if !ok || !hostChars(o.host) {
		return false
	}
	for _, entry := range allowed {
		p, ok := split(entry)
		if !ok || p.scheme != o.scheme || p.port != o.port {
			continue
		}
		if suffix, isWild := strings.CutPrefix(p.host, "*"); isWild {
			// suffix keeps its dot (".equitylist.co"), so "evilequitylist.co"
			// cannot match, and the bare domain itself is not a subdomain.
			if strings.HasSuffix(o.host, suffix) && len(o.host) > len(suffix) {
				return true
			}
			continue
		}
		if p.host == o.host {
			return true
		}
	}
	return false
}

// Of returns the origin of an absolute http(s) URL, or "" if it has none.
func Of(rawURL string) string {
	scheme, rest, found := strings.Cut(rawURL, "://")
	if !found || (scheme != "http" && scheme != "https") {
		return ""
	}
	if i := strings.IndexAny(rest, "/?#"); i >= 0 {
		rest = rest[:i]
	}
	if _, ok := split(scheme + "://" + rest); !ok {
		return ""
	}
	return scheme + "://" + strings.ToLower(rest)
}
