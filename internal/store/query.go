package store

import (
	"context"
	"fmt"
	"strings"
	"time"
)

// Filter narrows a comment list. Zero values mean "any".
type Filter struct {
	ProjectID   string
	URLKey      string // exact page, what the overlay asks for
	Origin      string // one environment
	Statuses    []string
	Author      string
	Assignee    string
	URLContains string
	Text        string
	Limit       int
	Offset      int
	NewestFirst bool
}

// Comments lists comments matching f, without replies.
func (s *Store) Comments(ctx context.Context, f Filter) ([]Comment, error) {
	var where []string
	var args []any
	add := func(cond string, v any) {
		args = append(args, v)
		where = append(where, fmt.Sprintf(cond, len(args)))
	}
	like := func(v string) string {
		return "%" + strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(v) + "%"
	}

	if f.ProjectID != "" {
		add("c.project_id = $%d", f.ProjectID)
	}
	if f.URLKey != "" {
		add("c.url_key = $%d", f.URLKey)
	}
	if f.Origin != "" {
		add("c.origin = $%d", f.Origin)
	}
	if len(f.Statuses) > 0 {
		add("c.status = any($%d)", f.Statuses)
	}
	if f.Author != "" {
		add("c.author_name ilike $%d", like(f.Author))
	}
	if f.Assignee != "" {
		add("c.assignee ilike $%d", like(f.Assignee))
	}
	if f.URLContains != "" {
		add("c.url_key ilike $%d", like(f.URLContains))
	}
	if f.Text != "" {
		add("c.body ilike $%d", like(f.Text))
	}
	sql := commentSelect
	if len(where) > 0 {
		sql += " where " + strings.Join(where, " and ")
	}
	order := "asc"
	if f.NewestFirst {
		order = "desc"
	}
	limit := f.Limit
	if limit <= 0 || limit > 500 {
		limit = 500
	}
	args = append(args, limit, max(f.Offset, 0))
	sql += fmt.Sprintf(" order by c.created_at %s limit $%d offset $%d", order, len(args)-1, len(args))

	rows, err := s.pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Comment{}
	for rows.Next() {
		c, err := scanComment(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// Environment is one origin that has comments in a project.
type Environment struct {
	Origin string    `json:"origin"`
	Open   int       `json:"open"`
	Total  int       `json:"total"`
	Latest time.Time `json:"latest"`
}

// Environments lists the origins with comments in a project, newest first —
// which, for PR previews, is the order people want them in.
func (s *Store) Environments(ctx context.Context, projectID string) ([]Environment, error) {
	rows, err := s.pool.Query(ctx, `
		select origin,
		       count(*) filter (where status in ('open', 'in_progress'))::int,
		       count(*)::int, max(created_at)
		from comments where ($1::uuid is null or project_id = $1::uuid)
		group by origin order by max(created_at) desc`, nullable(projectID))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Environment{}
	for rows.Next() {
		var e Environment
		if err := rows.Scan(&e.Origin, &e.Open, &e.Total, &e.Latest); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
