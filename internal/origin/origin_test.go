package origin

import "testing"

func TestMatch(t *testing.T) {
	allowed := []string{"https://*.equitylist.co", "http://localhost:3000"}
	cases := map[string]bool{
		"https://pr-123.equitylist.co":         true,
		"https://pr-1.preview.equitylist.co":   true, // any depth
		"https://PR-9.EquityList.co":           true, // hosts are case-insensitive
		"http://localhost:3000":                true,
		"https://equitylist.co":                false, // the bare domain is not a subdomain
		"https://evilequitylist.co":            false,
		"https://equitylist.co.evil.com":       false,
		"http://pr-1.equitylist.co":            false, // scheme must match
		"https://pr-1.equitylist.co:8443":      false, // so must the port
		"http://localhost:3001":                false,
		"https://pr-1.equitylist.co/path":      false,
		"https://user@pr-1.equitylist.co":      false,
		"null":                                 false,
		"":                                     false,
		"https://pr*1.equitylist.co":           false,
		"https://pr-1.equitylist.co\n.evil.io": false,
	}
	for in, want := range cases {
		if got := Match(allowed, in); got != want {
			t.Errorf("Match(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestValid(t *testing.T) {
	good := []string{"https://*.equitylist.co", "http://localhost:3102", "https://app.equitylist.co"}
	bad := []string{"https://*.co", "https://a.*.equitylist.co", "https://app.equitylist.co/",
		"app.equitylist.co", "ftp://x.co", "https://x.co:abc", "https://*"}
	for _, e := range good {
		if err := Valid(e); err != nil {
			t.Errorf("Valid(%q) = %v, want nil", e, err)
		}
	}
	for _, e := range bad {
		if Valid(e) == nil {
			t.Errorf("Valid(%q) = nil, want an error", e)
		}
	}
}

func TestOf(t *testing.T) {
	cases := map[string]string{
		"https://pr-1.equitylist.co/company/x?page=1#vr=1": "https://pr-1.equitylist.co",
		"http://localhost:3000/":                           "http://localhost:3000",
		"javascript:alert(1)":                              "",
		"https:///nohost":                                  "",
	}
	for in, want := range cases {
		if got := Of(in); got != want {
			t.Errorf("Of(%q) = %q, want %q", in, got, want)
		}
	}
}
