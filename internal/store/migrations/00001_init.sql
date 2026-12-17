-- +goose Up

-- An app that may post comments. The key ships in the page, so it is a public
-- name rather than a credential; origins is the real restriction.
create table projects (
  id         uuid primary key default gen_random_uuid(),
  key        text not null unique,
  name       text not null,
  origins    text[] not null default '{}',
  paused     boolean not null default false,
  created_at timestamptz not null default now()
);

create table comments (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  -- origin + path, query dropped: ?page=1 and ?page=2 are the same page.
  url_key     text not null,
  full_url    text not null,
  -- The environment, e.g. https://pr-123.equitylist.co. Comments stay per
  -- environment, and the inbox filters by this.
  origin      text not null,
  anchor      jsonb not null,
  body        text not null,
  status      text not null default 'open'
              check (status in ('open', 'in_progress', 'resolved', 'wontfix')),
  -- An alias the person typed, or the IAP email for inbox actions. Nothing
  -- here is an account.
  author_name text not null,
  assignee    text, -- unused since assignees were removed; kept so no migration drops data
  resolved_by text,
  user_agent  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  resolved_at timestamptz
);
create index comments_page on comments (project_id, url_key, status);
create index comments_env on comments (project_id, origin, created_at desc);

create table replies (
  id          uuid primary key default gen_random_uuid(),
  comment_id  uuid not null references comments(id) on delete cascade,
  author_name text not null,
  body        text not null,
  created_at  timestamptz not null default now()
);
create index replies_comment on replies (comment_id, created_at);

-- +goose Down
drop table replies;
drop table comments;
drop table projects;
