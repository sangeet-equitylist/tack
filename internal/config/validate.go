package config

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"

	"github.com/equitylist/tack/internal/origin"
)

var (
	validLevels  = map[string]bool{"debug": true, "info": true, "warn": true, "error": true}
	validFormats = map[string]bool{"text": true, "json": true}
	// KeyPattern is a project key: readable and upper-case, cairn style.
	KeyPattern = regexp.MustCompile(`^[A-Z0-9][A-Z0-9-]{2,63}$`)
)

// Validate refuses a configuration that would run without the protections
// that make running it acceptable. Every check here would otherwise surface
// as a puzzling failure later, or as no failure at all.
func (c Config) Validate() error {
	var problems []error
	add := func(format string, args ...any) { problems = append(problems, fmt.Errorf(format, args...)) }

	if strings.TrimSpace(c.Server.Addr) == "" {
		add("server.addr is required")
	}
	if c.Server.PublicURL != "" {
		if u, err := url.Parse(c.Server.PublicURL); err != nil || u.Scheme == "" || u.Host == "" {
			add("server.publicUrl %q must be absolute, like https://review.example.com", c.Server.PublicURL)
		}
	}
	if !validLevels[c.Log.Level] {
		add("log.level %q must be debug, info, warn or error", c.Log.Level)
	}
	if !validFormats[c.Log.Format] {
		add("log.format %q must be text or json", c.Log.Format)
	}
	if c.Env == "production" {
		if c.Inbox.DevEmail != "" {
			add("inbox.devEmail must be empty in production: it lets anyone reaching the server act as that person")
		}
		if c.Inbox.IAPAudience == "" {
			add("inbox.iapAudience is required in production, or the inbox accepts no one")
		}
	}
	problems = append(problems, validateProjects(c.Projects)...)
	return errors.Join(problems...)
}

func validateProjects(projects []Project) []error {
	var problems []error
	seen := map[string]bool{}
	for i, p := range projects {
		where := fmt.Sprintf("projects[%d]", i)
		if err := ValidKey(p.Key); err != nil {
			problems = append(problems, fmt.Errorf("%s: %w", where, err))
		} else if seen[p.Key] {
			problems = append(problems, fmt.Errorf("%s: key %q is used twice", where, p.Key))
		}
		seen[p.Key] = true
		if strings.TrimSpace(p.Name) == "" {
			problems = append(problems, fmt.Errorf("%s: name is required", where))
		}
		if err := ValidOrigins(p.Origins); err != nil {
			problems = append(problems, fmt.Errorf("%s: %w", where, err))
		}
	}
	return problems
}

// ValidKey checks a project key, for the config file and the CLI alike.
func ValidKey(key string) error {
	if !KeyPattern.MatchString(key) {
		return fmt.Errorf("key %q must be 3-64 upper-case letters, digits or dashes, like TACK-EQL-PREVIEWS", key)
	}
	return nil
}

// ValidOrigins refuses an empty list and any entry that could never match:
// such an entry silently blocks the site it was written to allow.
func ValidOrigins(origins []string) error {
	if len(origins) == 0 {
		return errors.New("at least one origin is required")
	}
	var problems []error
	for _, o := range origins {
		if err := origin.Valid(o); err != nil {
			problems = append(problems, err)
		}
	}
	return errors.Join(problems...)
}
