-- 0010: One shared copy of outside data, for everyone on the app.
--
-- Some outside lookups used to be kept only in the server's short-term
-- memory, which is wiped whenever the host starts a fresh copy of the app,
-- so the same data was fetched again and again. This table keeps one copy
-- that every person and every copy of the app shares:
--   - the list of current members of Congress (refreshed weekly),
--   - each legislator's profile (refreshed weekly),
--   - federal bill search results (kept 6 hours),
--   - congress.gov's "recently updated bills" list (kept 10 minutes).
--
-- Only the server (admin key) reads and writes it; nobody signed in can see
-- it directly.
--
-- Run in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run more than once.

create table if not exists public.api_cache (
  key text primary key,
  value jsonb not null,
  fetched_at timestamptz not null default now()
);
create index if not exists api_cache_fetched_at_idx on public.api_cache (fetched_at);

alter table public.api_cache enable row level security;
-- No policies on purpose: only the admin key (which skips these rules) can use it.

insert into public.schema_migrations (id, name)
values ('0010', 'Shared cache of outside data')
on conflict (id) do nothing;

notify pgrst, 'reload schema';
