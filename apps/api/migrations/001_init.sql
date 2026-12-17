create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table sessions (
  id text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null
);

create table comments (
  id uuid primary key default gen_random_uuid(),
  url_key text not null,          -- origin + pathname (query dropped) used to group comments per page
  full_url text not null,         -- exact URL the comment was made on; deep link = full_url#vr=<id>
  anchor jsonb not null,          -- element locators, see packages/overlay/src/anchor.ts
  body text not null,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'wontfix')),
  author_id uuid not null references users(id),
  assignee_id uuid references users(id),
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index comments_url_status on comments (url_key, status);
create index comments_assignee_status on comments (assignee_id, status);

create table replies (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references comments(id) on delete cascade,
  author_id uuid not null references users(id),
  body text not null,
  created_at timestamptz not null default now()
);
create index replies_comment on replies (comment_id, created_at);
