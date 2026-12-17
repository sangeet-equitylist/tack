// Package config is tackserver's configuration file.
//
// Same shape as cairnserver's: one YAML file, `${env:NAME}` for anything
// secret, environment variables over the file, flags over both. A deployment
// reviews and diffs this file; it never holds a credential.
package config

import (
	"fmt"
	"net/url"
	"strings"
	"time"
)

// Version is the only config schema this build understands.
const Version = 1

// Config is the whole file.
type Config struct {
	Version  int       `yaml:"version"`
	Env      string    `yaml:"env"`
	Server   Server    `yaml:"server"`
	Database Database  `yaml:"database"`
	Log      Log       `yaml:"log"`
	Inbox    Inbox     `yaml:"inbox"`
	Paused   bool      `yaml:"paused"`
	Projects []Project `yaml:"projects"`

	// Path is where this was read from, for diagnostics. Empty means defaults.
	Path string `yaml:"-"`
}

// Server is the listener.
type Server struct {
	// Addr is what the process binds. Loopback by default.
	Addr string `yaml:"addr"`
	// PublicURL is what browsers use to reach it, once a proxy is in front.
	PublicURL     string   `yaml:"publicUrl"`
	ShutdownGrace Duration `yaml:"shutdownGrace"`
}

// URL is the address people reach, for logs and links.
func (s Server) URL() string {
	if s.PublicURL != "" {
		return strings.TrimRight(s.PublicURL, "/")
	}
	return "http://" + s.Addr
}

// Database is the connection. Either a URL, or the parts.
type Database struct {
	URL      string `yaml:"url"`
	Host     string `yaml:"host"`
	Port     int    `yaml:"port"`
	Name     string `yaml:"name"`
	User     string `yaml:"user"`
	Password string `yaml:"password"`
	SSLMode  string `yaml:"sslMode"`
	MaxConns int    `yaml:"maxConns"`
	// Migrate applies pending migrations at startup. Right for one instance;
	// several should run `tackserver migrate` as a deploy step instead.
	Migrate bool `yaml:"migrate"`
}

// ConnectionURL is the URL when given, or one assembled from the parts.
func (d Database) ConnectionURL() string {
	if d.URL != "" {
		return d.URL
	}
	u := url.URL{Scheme: "postgres", Host: fmt.Sprintf("%s:%d", d.Host, d.Port), Path: "/" + d.Name}
	if d.User != "" {
		u.User = url.UserPassword(d.User, d.Password)
	}
	u.RawQuery = "sslmode=" + d.SSLMode
	return u.String()
}

// Log is where output goes and how it reads.
type Log struct {
	Level  string `yaml:"level"`
	Format string `yaml:"format"`
}

// Inbox guards the triage UI, which sits behind Google IAP.
type Inbox struct {
	// IAPAudience is the backend service IAP signs for:
	// /projects/<number>/global/backendServices/<id>. Required in production.
	IAPAudience string `yaml:"iapAudience"`
	// DevEmail skips IAP and treats every inbox request as this person.
	// Refused when env is production.
	DevEmail string `yaml:"devEmail"`
}

// Project is one app that may post comments: a public key that ships in the
// page, and the origins allowed to use it. Like a cairn bucket, the key is a
// name, not a credential — the origin list is what restricts posting.
type Project struct {
	Key     string   `yaml:"key"`
	Name    string   `yaml:"name"`
	Origins []string `yaml:"origins"`
	Paused  bool     `yaml:"paused"`
}

// Duration reads "15s" from YAML.
type Duration time.Duration

// UnmarshalYAML accepts a Go duration string.
func (d *Duration) UnmarshalYAML(unmarshal func(any) error) error {
	var s string
	if err := unmarshal(&s); err != nil {
		return err
	}
	v, err := time.ParseDuration(s)
	if err != nil {
		return fmt.Errorf("invalid duration %q: %w", s, err)
	}
	*d = Duration(v)
	return nil
}

// Std is the duration as time.Duration.
func (d Duration) Std() time.Duration { return time.Duration(d) }

// Defaults is the configuration with no file and no flags. Every default is
// the cautious one: loopback, no migrations at startup, no inbox bypass.
func Defaults() Config {
	return Config{
		Version: Version,
		Env:     "development",
		Server:  Server{Addr: "127.0.0.1:8089", ShutdownGrace: Duration(15 * time.Second)},
		Database: Database{
			Host: "localhost", Port: 5432, Name: "tack", SSLMode: "disable", MaxConns: 8,
		},
		Log: Log{Level: "info", Format: "text"},
	}
}
