-- +goose Up

-- One optional screenshot per comment, taken in the reporter's browser when
-- they asked for it. Goes when its comment goes.
create table screenshots (
  comment_id   uuid primary key references comments(id) on delete cascade,
  content_type text not null check (content_type in ('image/webp', 'image/png', 'image/jpeg')),
  bytes        bytea not null,
  created_at   timestamptz not null default now()
);

-- +goose Down
drop table screenshots;
