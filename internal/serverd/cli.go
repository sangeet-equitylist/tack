package serverd

import (
	"context"
	"fmt"
	"io"
	"runtime"
	"runtime/debug"

	"github.com/spf13/cobra"

	"github.com/equitylist/tack/internal/config"
	"github.com/equitylist/tack/internal/store"
)

// Version and Commit are stamped at build time with -ldflags (see make/build.mk).
var (
	Version = ""
	Commit  = ""
)

// describe names the build: the stamped version, or the VCS revision Go
// records in any binary built inside a repository.
func describe() string {
	v, c := Version, Commit
	if c == "" {
		if info, ok := debug.ReadBuildInfo(); ok {
			for _, s := range info.Settings {
				if s.Key == "vcs.revision" && len(s.Value) >= 7 {
					c = s.Value[:7]
				}
			}
		}
	}
	switch {
	case v == "" && c == "":
		return "dev"
	case v == "":
		return c
	case c == "":
		return v
	}
	return v + " (" + c + ")"
}

type globals struct{ configPath string }

func (g *globals) config() (config.Config, error) {
	return config.Load(config.Options{Path: g.configPath})
}

// openStore loads the config and connects, for the commands that need both.
func (g *globals) openStore(ctx context.Context) (*store.Store, error) {
	cfg, err := g.config()
	if err != nil {
		return nil, err
	}
	return store.Open(ctx, cfg.Database.ConnectionURL(), 2)
}

// Execute runs tackserver and returns the process exit code: 0 fine, 2 not.
func Execute(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	g := &globals{}
	root := &cobra.Command{
		Use:   "tackserver",
		Short: "Serve Tack comments, the inbox, and the overlay",
		Long: "tackserver is configured by a file — tackserver.yaml in the working directory,\n" +
			"config/, ~/.config/tack/ or /etc/tack/ — overridden by\n" +
			"environment variables.\n\nRun `tackserver config` to see what actually resolved.",
		SilenceUsage:  true,
		SilenceErrors: true,
	}
	root.PersistentFlags().StringVarP(&g.configPath, "config", "c", "", "path to tackserver.yaml")
	root.AddCommand(
		serveCommand(g, stdout), migrateCommand(g, stdout), configCommand(g, stdout),
		projectCommand(g, stdout),
		&cobra.Command{
			Use: "version", Short: "Print the version", Args: cobra.NoArgs,
			RunE: func(*cobra.Command, []string) error {
				fmt.Fprintf(stdout, "tackserver %s %s/%s %s\n", describe(), runtime.GOOS, runtime.GOARCH, runtime.Version())
				return nil
			},
		},
	)
	root.SetArgs(args)
	root.SetOut(stdout)
	root.SetErr(stderr)
	if err := root.ExecuteContext(ctx); err != nil {
		fmt.Fprintf(stderr, "\n%s\n", err)
		return 2
	}
	return 0
}
