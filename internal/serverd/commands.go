package serverd

import (
	"fmt"
	"io"
	"net/url"

	"github.com/spf13/cobra"

	"github.com/equitylist/tack/internal/store"
)

func serveCommand(g *globals, stdout io.Writer) *cobra.Command {
	var migrate bool
	cmd := &cobra.Command{
		Use: "serve", Short: "Serve the API, the inbox and the overlay", Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := g.config()
			if err != nil {
				return err
			}
			if migrate {
				cfg.Database.Migrate = true
			}
			return Serve(cmd.Context(), cfg, stdout)
		},
	}
	cmd.Flags().BoolVar(&migrate, "migrate", false, "apply pending migrations before serving")
	return cmd
}

func migrateCommand(g *globals, stdout io.Writer) *cobra.Command {
	var down bool
	cmd := &cobra.Command{
		Use: "migrate", Short: "Apply pending migrations (or roll back one with --down)", Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := g.config()
			if err != nil {
				return err
			}
			u := cfg.Database.ConnectionURL()
			if down {
				err = store.MigrateDown(cmd.Context(), u)
			} else {
				err = store.Migrate(cmd.Context(), u)
			}
			if err != nil {
				return err
			}
			v, err := store.SchemaVersion(cmd.Context(), u)
			if err != nil {
				return err
			}
			fmt.Fprintf(stdout, "schema is at version %d\n", v)
			return nil
		},
	}
	cmd.Flags().BoolVar(&down, "down", false, "roll back one migration (development only)")
	return cmd
}

// configCommand prints what resolved, with the database password masked: this
// output gets pasted into tickets.
func configCommand(g *globals, stdout io.Writer) *cobra.Command {
	return &cobra.Command{
		Use: "config", Short: "Print the configuration tackserver would run with", Args: cobra.NoArgs,
		RunE: func(*cobra.Command, []string) error {
			cfg, err := g.config()
			if err != nil {
				return err
			}
			file := cfg.Path
			if file == "" {
				file = "(none — defaults and environment)"
			}
			row := func(k string, v any) { fmt.Fprintf(stdout, "  %-22s %v\n", k, v) }
			row("file", file)
			row("env", cfg.Env)
			row("server.addr", cfg.Server.Addr)
			row("server.publicUrl", cfg.Server.URL())
			row("database", masked(cfg.Database.ConnectionURL()))
			row("database.migrate", cfg.Database.Migrate)
			row("log", cfg.Log.Level+" / "+cfg.Log.Format)
			row("inbox.iapAudience", orDash(cfg.Inbox.IAPAudience))
			row("inbox.devEmail", orDash(cfg.Inbox.DevEmail))
			row("paused", cfg.Paused)
			for _, p := range cfg.Projects {
				row("project (seed)", fmt.Sprintf("%s  %s  %v", p.Key, p.Name, p.Origins))
			}
			return nil
		},
	}
}

func masked(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.User == nil {
		return raw
	}
	if _, has := u.User.Password(); has {
		u.User = url.UserPassword(u.User.Username(), "xxxxx")
	}
	return u.String()
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}
