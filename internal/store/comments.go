package store

import (
	"context"
	"encoding/json"
	"time"
)

// Comment is one note pinned to an element. JSON names match what the overlay
// and the inbox read.
type Comment struct {
	ID         string          `json:"id"`
	ProjectKey string          `json:"project_key"`
	URLKey     string          `json:"url_key"`
	FullURL    string          `json:"full_url"`
	Origin     string          `json:"origin"`
	Anchor     json.RawMessage `json:"anchor"`
	Body       string          `json:"body"`
	Status     string          `json:"status"`
	AuthorName string          `json:"author_name"`
	ResolvedBy *string         `json:"resolved_by"`
	ReplyCount int             `json:"reply_count"`
	CreatedAt  time.Time       `json:"created_at"`
	UpdatedAt  time.Time       `json:"updated_at"`
	ResolvedAt *time.Time      `json:"resolved_at"`
	HasShot    bool            `json:"has_screenshot"`
	Replies    []Reply         `json:"replies,omitzero"` // [] on a thread, absent on list rows
}

// Reply is one message under a comment.
type Reply struct {
	ID         string    `json:"id"`
	AuthorName string    `json:"author_name"`
	Body       string    `json:"body"`
	CreatedAt  time.Time `json:"created_at"`
}

// NewComment is what a create needs; the API has validated all of it.
type NewComment struct {
	ProjectID, URLKey, FullURL, Origin string
	Anchor                             []byte
	Body, AuthorName, UserAgent        string
}

const commentSelect = `
select c.id, p.key, c.url_key, c.full_url, c.origin, c.anchor, c.body, c.status,
       c.author_name, c.resolved_by,
       (select count(*) from replies r where r.comment_id = c.id)::int,
       c.created_at, c.updated_at, c.resolved_at,
       exists(select 1 from screenshots s where s.comment_id = c.id)
from comments c join projects p on p.id = c.project_id`

func scanComment(row interface{ Scan(...any) error }) (Comment, error) {
	var c Comment
	var anchor []byte
	err := row.Scan(&c.ID, &c.ProjectKey, &c.URLKey, &c.FullURL, &c.Origin, &anchor, &c.Body, &c.Status,
		&c.AuthorName, &c.ResolvedBy, &c.ReplyCount, &c.CreatedAt, &c.UpdatedAt, &c.ResolvedAt, &c.HasShot)
	c.Anchor = anchor
	return c, err
}

// CreateComment inserts a comment and returns it.
func (s *Store) CreateComment(ctx context.Context, n NewComment) (Comment, error) {
	var id string
	err := s.pool.QueryRow(ctx, `
		insert into comments (project_id, url_key, full_url, origin, anchor, body, author_name, user_agent)
		values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8) returning id`,
		n.ProjectID, n.URLKey, n.FullURL, n.Origin, string(n.Anchor), n.Body, n.AuthorName, n.UserAgent).Scan(&id)
	if err != nil {
		return Comment{}, err
	}
	return s.Comment(ctx, id, n.ProjectID)
}

// Comment returns one comment with its replies. projectID scopes the lookup;
// "" means any project, which only the inbox may ask for.
func (s *Store) Comment(ctx context.Context, id, projectID string) (Comment, error) {
	c, err := scanComment(s.pool.QueryRow(ctx,
		commentSelect+` where c.id = $1 and ($2::uuid is null or c.project_id = $2::uuid)`, id, nullable(projectID)))
	if err != nil {
		return c, notFound(err)
	}
	rows, err := s.pool.Query(ctx,
		`select id, author_name, body, created_at from replies where comment_id = $1 order by created_at`, id)
	if err != nil {
		return c, err
	}
	defer rows.Close()
	c.Replies = []Reply{}
	for rows.Next() {
		var r Reply
		if err := rows.Scan(&r.ID, &r.AuthorName, &r.Body, &r.CreatedAt); err != nil {
			return c, err
		}
		c.Replies = append(c.Replies, r)
	}
	return c, rows.Err()
}

// AddReply appends a reply; projectID scopes it like Comment.
func (s *Store) AddReply(ctx context.Context, commentID, projectID, author, body string) (Comment, error) {
	if _, err := s.Comment(ctx, commentID, projectID); err != nil {
		return Comment{}, err
	}
	if _, err := s.pool.Exec(ctx,
		`insert into replies (comment_id, author_name, body) values ($1, $2, $3)`, commentID, author, body); err != nil {
		return Comment{}, err
	}
	if _, err := s.pool.Exec(ctx, `update comments set updated_at = now() where id = $1`, commentID); err != nil {
		return Comment{}, err
	}
	return s.Comment(ctx, commentID, projectID)
}

// nullable maps "" to SQL NULL, for the optional project scope.
func nullable(s string) any {
	if s == "" {
		return nil
	}
	return s
}
