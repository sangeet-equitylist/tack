package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func write(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), FileName)
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func env(vars map[string]string) func(string) (string, bool) {
	return func(k string) (string, bool) { v, ok := vars[k]; return v, ok }
}

func TestLoadExpandsEnvAndSeedsProjects(t *testing.T) {
	path := write(t, `
version: 1
database:
  url: ${env:DATABASE_URL:-postgres://localhost/fallback}
server:
  shutdownGrace: 5s
projects:
  - key: TACK-EQL-PREVIEWS
    name: EquityList previews
    origins: [https://*.equitylist.co]
`)
	cfg, err := Load(Options{Path: path, LookupEnv: env(map[string]string{"DATABASE_URL": "postgres://db/x"})})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Database.ConnectionURL() != "postgres://db/x" {
		t.Errorf("db url = %q", cfg.Database.ConnectionURL())
	}
	if cfg.Server.ShutdownGrace.Std().Seconds() != 5 {
		t.Errorf("grace = %v", cfg.Server.ShutdownGrace.Std())
	}
	if len(cfg.Projects) != 1 || cfg.Projects[0].Origins[0] != "https://*.equitylist.co" {
		t.Errorf("projects = %+v", cfg.Projects)
	}

	cfg, err = Load(Options{Path: path, LookupEnv: env(nil)})
	if err != nil || cfg.Database.URL != "postgres://localhost/fallback" {
		t.Errorf("fallback: %q, %v", cfg.Database.URL, err)
	}
}

func TestLoadRefusesUnknownKeys(t *testing.T) {
	path := write(t, "version: 1\nservr:\n  addr: x\n")
	if _, err := Load(Options{Path: path, LookupEnv: env(nil)}); err == nil {
		t.Fatal("a misspelled key loaded without complaint")
	}
}

func TestValidateProduction(t *testing.T) {
	cfg := Defaults()
	cfg.Env = "production"
	cfg.Inbox.DevEmail = "me@equitylist.co"
	err := cfg.Validate()
	if err == nil || !strings.Contains(err.Error(), "devEmail") || !strings.Contains(err.Error(), "iapAudience") {
		t.Fatalf("production with a dev bypass and no audience: %v", err)
	}
}

func TestValidateProjects(t *testing.T) {
	cfg := Defaults()
	cfg.Projects = []Project{
		{Key: "VR-ONE", Name: "One", Origins: []string{"https://*.co"}},
		{Key: "VR-ONE", Name: "", Origins: nil},
		{Key: "lower", Name: "x", Origins: []string{"https://ok.example.com"}},
	}
	err := cfg.Validate()
	for _, want := range []string{"wildcard", "used twice", "name is required", "at least one origin", "upper-case"} {
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("want %q in %v", want, err)
		}
	}
}
