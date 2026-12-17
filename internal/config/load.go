package config

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"

	"github.com/goccy/go-yaml"
)

// FileName is the config file tackserver looks for.
const FileName = "tackserver.yaml"

// SearchPaths are tried in order when no path is given: a checkout beats a
// machine-wide install, and /etc is last so a deployment can put one there.
func SearchPaths() []string {
	paths := []string{FileName, filepath.Join("config", FileName)}
	if home, err := os.UserHomeDir(); err == nil {
		paths = append(paths, filepath.Join(home, ".config", "tack", FileName))
	}
	return append(paths, filepath.Join("/etc", "tack", FileName))
}

// Options controls a load.
type Options struct {
	Path      string                      // explicit file; empty searches SearchPaths
	LookupEnv func(string) (string, bool) // nil means the process environment
}

// Load reads defaults, then the file, then the environment. Flags are applied
// by the caller, which is the only one that knows which were typed.
func Load(opts Options) (Config, error) {
	if opts.LookupEnv == nil {
		opts.LookupEnv = os.LookupEnv
	}
	cfg := Defaults()
	path, err := resolvePath(opts.Path)
	if err != nil {
		return cfg, err
	}
	if path != "" {
		raw, err := os.ReadFile(path) //nolint:gosec // the operator named this file
		if err != nil {
			return cfg, fmt.Errorf("reading config %s: %w", path, err)
		}
		// Strict: a misspelled key is a setting that silently did nothing.
		expanded := expand(raw, opts.LookupEnv)
		if err := yaml.UnmarshalWithOptions(expanded, &cfg, yaml.DisallowUnknownField()); err != nil {
			return cfg, fmt.Errorf("in %s: %w", path, err)
		}
		if cfg.Version != Version {
			return cfg, fmt.Errorf("in %s: unsupported version %d, this build understands %d", path, cfg.Version, Version)
		}
		cfg.Path = path
	}
	applyEnv(&cfg, opts.LookupEnv)
	return cfg, cfg.Validate()
}

func resolvePath(explicit string) (string, error) {
	if explicit != "" {
		if _, err := os.Stat(explicit); err != nil {
			return "", fmt.Errorf("cannot read config %s: %w", explicit, err)
		}
		return explicit, nil
	}
	for _, candidate := range SearchPaths() {
		if st, err := os.Stat(candidate); err == nil && !st.IsDir() {
			return candidate, nil
		}
	}
	return "", nil
}

var envRef = regexp.MustCompile(`\$\{env:([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}`)

// expand replaces ${env:NAME} and ${env:NAME:-fallback}. An unset variable
// with no fallback becomes empty, and Validate reports the setting it left
// empty — which names the problem better than "variable not set" would.
func expand(raw []byte, lookup func(string) (string, bool)) []byte {
	return envRef.ReplaceAllFunc(raw, func(m []byte) []byte {
		sub := envRef.FindSubmatch(m)
		if v, ok := lookup(string(sub[1])); ok && v != "" {
			return []byte(v)
		}
		return sub[2]
	})
}

// Environment variables, for a deployment that would rather not mount a file.
const (
	EnvDatabaseURL   = "DATABASE_URL"
	EnvAddr          = "TACK_ADDR"
	EnvPublicURL     = "TACK_PUBLIC_URL"
	EnvEnvironment   = "TACK_ENV"
	EnvLogLevel      = "TACK_LOG_LEVEL"
	EnvLogFormat     = "TACK_LOG_FORMAT"
	EnvIAPAudience   = "TACK_IAP_AUDIENCE"
	EnvInboxDevEmail = "TACK_INBOX_DEV_EMAIL"
)

func applyEnv(cfg *Config, lookup func(string) (string, bool)) {
	set := func(name string, into *string) {
		if v, ok := lookup(name); ok && v != "" {
			*into = v
		}
	}
	set(EnvDatabaseURL, &cfg.Database.URL)
	set(EnvAddr, &cfg.Server.Addr)
	set(EnvPublicURL, &cfg.Server.PublicURL)
	set(EnvEnvironment, &cfg.Env)
	set(EnvLogLevel, &cfg.Log.Level)
	set(EnvLogFormat, &cfg.Log.Format)
	set(EnvIAPAudience, &cfg.Inbox.IAPAudience)
	set(EnvInboxDevEmail, &cfg.Inbox.DevEmail)
}
