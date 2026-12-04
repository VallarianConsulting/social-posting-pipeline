-- The two tables the pipeline needs. The claim is the double-post guard: one row per
-- (run day, platform, post), created BEFORE the post is attempted. A log row alone cannot
-- be the guard, because the post can succeed while the log write fails.

create table if not exists social_post_claims (
  day         text        not null,   -- UTC run day, YYYY-MM-DD
  platform    text        not null,
  content_id  text        not null,
  owner       text        not null,   -- the run that took the slot
  status      text        not null default 'claimed'
              check (status in ('claimed', 'posted', 'failed')),
  claimed_at  timestamptz not null default now(),
  -- The uniqueness is the whole guarantee. A second claimer gets a conflict, not a second row.
  primary key (day, platform, content_id)
);

create table if not exists social_post_log (
  id           bigserial primary key,
  day          text        not null,
  platform     text        not null,
  content_id   text        not null,
  status       text        not null
               check (status in ('posted', 'failed', 'dry_run')),
  external_id  text,                  -- the id the platform returned
  confirmed    boolean     not null default false,  -- the read-back result, kept separate from the post
  run_id       text        not null,
  recorded_at  timestamptz not null default now()
);

-- The day counter reads this. The index exists so the read is bounded, not a full scan.
create index if not exists social_post_log_day_idx on social_post_log (day, status);
