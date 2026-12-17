package store

import "context"

// Patch changes a comment's status or assignee. Nil fields are left alone.
type Patch struct {
	Status *string
	// SetAssignee distinguishes "clear the assignee" (true, nil) from "leave it".
	SetAssignee bool
	Assignee    *string
	// Actor is recorded as resolved_by when the status becomes done.
	Actor string
}

// PatchComment applies p; projectID scopes it like Comment.
//
// resolved_at and resolved_by follow the status in the same statement, so a
// comment can never read as resolved with no record of when or by whom.
func (s *Store) PatchComment(ctx context.Context, id, projectID string, p Patch) (Comment, error) {
	tag, err := s.pool.Exec(ctx, `
		update comments set
		  status      = coalesce($3::text, status),
		  assignee    = case when $4 then $5::text else assignee end,
		  resolved_at = case when coalesce($3::text, status) in ('resolved', 'wontfix')
		                     then coalesce(resolved_at, now()) else null end,
		  resolved_by = case when coalesce($3::text, status) in ('resolved', 'wontfix')
		                     then coalesce(resolved_by, $6::text) else null end,
		  updated_at  = now()
		where id = $1 and ($2::uuid is null or project_id = $2::uuid)`,
		id, nullable(projectID), p.Status, p.SetAssignee, p.Assignee, p.Actor)
	if err != nil {
		return Comment{}, err
	}
	if tag.RowsAffected() == 0 {
		return Comment{}, ErrNotFound
	}
	return s.Comment(ctx, id, projectID)
}
