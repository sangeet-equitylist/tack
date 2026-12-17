package store

import "context"

// DeleteEnvironment removes every comment (and, by cascade, every reply)
// left on one origin. projectID scopes it like Comments; "" means any
// project. It returns how many comments were removed.
func (s *Store) DeleteEnvironment(ctx context.Context, projectID, origin string) (int64, error) {
	tag, err := s.pool.Exec(ctx,
		`delete from comments where origin = $1 and ($2::uuid is null or project_id = $2::uuid)`,
		origin, nullable(projectID))
	return tag.RowsAffected(), err
}
