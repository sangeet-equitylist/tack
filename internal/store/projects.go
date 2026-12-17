package store

import (
	"context"
	"fmt"
	"time"
)

// Project is an app allowed to post comments.
type Project struct {
	ID        string    `json:"id"`
	Key       string    `json:"key"`
	Name      string    `json:"name"`
	Origins   []string  `json:"origins"`
	Paused    bool      `json:"paused"`
	CreatedAt time.Time `json:"created_at"`
}

const projectCols = `id, key, name, origins, paused, created_at`

func scanProject(row interface{ Scan(...any) error }) (Project, error) {
	var p Project
	err := row.Scan(&p.ID, &p.Key, &p.Name, &p.Origins, &p.Paused, &p.CreatedAt)
	return p, err
}

// SeedProjects creates the projects the config file names, if missing.
//
// The file seeds; the table owns — cairn's rule. A project that already exists
// is left alone, so a pause or an origin change made later survives restarts.
// Returns the keys it created.
func (s *Store) SeedProjects(ctx context.Context, projects []Project) ([]string, error) {
	var created []string
	for _, p := range projects {
		tag, err := s.pool.Exec(ctx,
			`insert into projects (key, name, origins, paused) values ($1, $2, $3, $4) on conflict (key) do nothing`,
			p.Key, p.Name, p.Origins, p.Paused)
		if err != nil {
			return created, fmt.Errorf("seeding project %s: %w", p.Key, err)
		}
		if tag.RowsAffected() == 1 {
			created = append(created, p.Key)
		}
	}
	return created, nil
}

// Projects lists every project, oldest first.
func (s *Store) Projects(ctx context.Context) ([]Project, error) {
	rows, err := s.pool.Query(ctx, `select `+projectCols+` from projects order by created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Project
	for rows.Next() {
		p, err := scanProject(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ProjectByKey finds a project by its public key.
func (s *Store) ProjectByKey(ctx context.Context, key string) (Project, error) {
	p, err := scanProject(s.pool.QueryRow(ctx, `select `+projectCols+` from projects where key = $1`, key))
	return p, notFound(err)
}

// CreateProject adds a project. The caller validates key and origins.
func (s *Store) CreateProject(ctx context.Context, key, name string, origins []string) (Project, error) {
	return scanProject(s.pool.QueryRow(ctx,
		`insert into projects (key, name, origins) values ($1, $2, $3) returning `+projectCols,
		key, name, origins))
}

// SetProjectOrigins replaces a project's origin list.
func (s *Store) SetProjectOrigins(ctx context.Context, key string, origins []string) error {
	return s.exec1(ctx, `update projects set origins = $2 where key = $1`, key, origins)
}

// SetProjectPaused stops or resumes posting for one project.
func (s *Store) SetProjectPaused(ctx context.Context, key string, paused bool) error {
	return s.exec1(ctx, `update projects set paused = $2 where key = $1`, key, paused)
}

// exec1 runs a statement that must touch exactly one row.
func (s *Store) exec1(ctx context.Context, sql string, args ...any) error {
	tag, err := s.pool.Exec(ctx, sql, args...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
