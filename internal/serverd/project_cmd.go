package serverd

import (
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/spf13/cobra"

	"github.com/equitylist/tack/internal/config"
	"github.com/equitylist/tack/internal/store"
)

// projectCommand manages projects: there are only ever a handful, so a CLI
// beats a UI. Changes reach a running server within api.projectTTL.
func projectCommand(g *globals, stdout io.Writer) *cobra.Command {
	cmd := &cobra.Command{Use: "project", Short: "List, create and change projects (apps allowed to post comments)"}

	var name string
	var origins []string
	create := &cobra.Command{
		Use: "create KEY --name NAME --origin ORIGIN...", Short: "Create a project", Args: cobra.ExactArgs(1),
		RunE: func(c *cobra.Command, args []string) error {
			if err := errors.Join(config.ValidKey(args[0]), config.ValidOrigins(origins)); err != nil {
				return err
			}
			if strings.TrimSpace(name) == "" {
				return errors.New("--name is required")
			}
			db, err := g.openStore(c.Context())
			if err != nil {
				return err
			}
			defer db.Close()
			p, err := db.CreateProject(c.Context(), args[0], name, origins)
			if err != nil {
				return err
			}
			fmt.Fprintf(stdout, "created %s\n\n  <script src=\"…/overlay.js\" data-api=\"https://TACK_HOST\" data-project=\"%s\" defer></script>\n", p.Key, p.Key)
			return nil
		},
	}
	create.Flags().StringVar(&name, "name", "", "human name, e.g. \"EquityList previews\"")
	create.Flags().StringSliceVar(&origins, "origin", nil, "allowed origin, repeatable: https://*.equitylist.co")

	var newOrigins []string
	setOrigins := &cobra.Command{
		Use: "origins KEY --origin ORIGIN...", Short: "Replace a project's allowed origins", Args: cobra.ExactArgs(1),
		RunE: func(c *cobra.Command, args []string) error {
			if err := config.ValidOrigins(newOrigins); err != nil {
				return err
			}
			return withStore(c, g, func(db *store.Store) error { return db.SetProjectOrigins(c.Context(), args[0], newOrigins) },
				stdout, "updated origins for "+args[0])
		},
	}
	setOrigins.Flags().StringSliceVar(&newOrigins, "origin", nil, "allowed origin, repeatable")

	list := &cobra.Command{
		Use: "list", Short: "List projects", Args: cobra.NoArgs,
		RunE: func(c *cobra.Command, _ []string) error {
			return withStore(c, g, func(db *store.Store) error {
				ps, err := db.Projects(c.Context())
				for _, p := range ps {
					state := "active"
					if p.Paused {
						state = "PAUSED"
					}
					fmt.Fprintf(stdout, "  %-24s %-7s %-28s %v\n", p.Key, state, p.Name, p.Origins)
				}
				return err
			}, stdout, "")
		},
	}
	cmd.AddCommand(create, setOrigins, list, pauseCommand(g, stdout, true), pauseCommand(g, stdout, false))
	return cmd
}

func pauseCommand(g *globals, stdout io.Writer, pause bool) *cobra.Command {
	use, short, done := "resume KEY", "Accept comments for a project again", "resumed "
	if pause {
		use, short, done = "pause KEY", "Refuse every page request for a project, without a redeploy", "paused "
	}
	return &cobra.Command{
		Use: use, Short: short, Args: cobra.ExactArgs(1),
		RunE: func(c *cobra.Command, args []string) error {
			return withStore(c, g, func(db *store.Store) error { return db.SetProjectPaused(c.Context(), args[0], pause) },
				stdout, done+args[0])
		},
	}
}

func withStore(c *cobra.Command, g *globals, fn func(*store.Store) error, stdout io.Writer, ok string) error {
	db, err := g.openStore(c.Context())
	if err != nil {
		return err
	}
	defer db.Close()
	if err := fn(db); errors.Is(err, store.ErrNotFound) {
		return errors.New("no such project")
	} else if err != nil {
		return err
	}
	if ok != "" {
		fmt.Fprintln(stdout, ok)
	}
	return nil
}
