package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// ErrExists: the comment already has a screenshot.
var ErrExists = errors.New("already exists")

// AttachWindow is how long after a comment is created its screenshot may be
// added. The page uploads right after saving; a late upload is someone else.
const AttachWindow = "15 minutes"

// SaveScreenshot stores the screenshot for a comment in projectID ("" = any).
// ErrNotFound when the comment is missing, in another project or too old;
// ErrExists when it already has one.
func (s *Store) SaveScreenshot(ctx context.Context, commentID, projectID, contentType string, data []byte) error {
	tag, err := s.pool.Exec(ctx, `
		insert into screenshots (comment_id, content_type, bytes)
		select c.id, $3, $4 from comments c
		where c.id = $1 and ($2::uuid is null or c.project_id = $2::uuid)
		  and c.created_at > now() - interval '`+AttachWindow+`'
		on conflict (comment_id) do nothing`,
		commentID, nullable(projectID), contentType, data)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 1 {
		return nil
	}
	if _, err := s.Screenshot(ctx, commentID); err == nil {
		return ErrExists
	}
	return ErrNotFound
}

// Screenshot returns a comment's screenshot.
type Shot struct {
	ContentType string
	Bytes       []byte
}

func (s *Store) Screenshot(ctx context.Context, commentID string) (Shot, error) {
	var sh Shot
	err := s.pool.QueryRow(ctx, `select content_type, bytes from screenshots where comment_id = $1`, commentID).
		Scan(&sh.ContentType, &sh.Bytes)
	if errors.Is(err, pgx.ErrNoRows) {
		return sh, ErrNotFound
	}
	return sh, err
}
