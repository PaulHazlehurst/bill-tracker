-- 0009: Maryland General Assembly bills, and alerts within the hour.
--
-- 1. md_bills: every bill in Maryland's current session, refreshed hourly
--    from LegiScan. This is what Maryland search looks through. Only bills
--    someone opens or tracks are copied into `bills`, where they work like
--    any federal bill (positions, clients, alerts, export, Insights).
-- 2. bill_events.instant_sent_at: the hourly check sends phone alerts and
--    texts as soon as something changes and stamps this, so the morning
--    run doesn't send them again. The morning email summary is unchanged.
--
-- Run in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run more than once.

create table if not exists public.md_bills (
  legiscan_bill_id integer primary key,
  bill_id text not null,                -- our id, e.g. mdhb-1234-2027
  bill_number text not null,            -- "HB 1234"
  session_id integer,
  session_year integer not null,
  title text not null,
  description text,
  status integer,
  status_date date,
  last_action text,
  last_action_date date,
  change_hash text not null,
  legiscan_url text,
  updated_at timestamptz not null default now()
);
create unique index if not exists md_bills_bill_id_idx on public.md_bills (bill_id);
create index if not exists md_bills_session_year_idx on public.md_bills (session_year);

-- Public information from the legislature: anyone signed in can read it.
-- Only the server (admin key) writes it.
alter table public.md_bills enable row level security;
drop policy if exists md_bills_read on public.md_bills;
create policy md_bills_read on public.md_bills for select to authenticated using (true);

alter table public.bill_events add column if not exists instant_sent_at timestamptz;
create index if not exists bill_events_instant_pending_idx on public.bill_events (occurred_at) where instant_sent_at is null;

insert into public.schema_migrations (id, name)
values ('0009', 'Maryland bills and hourly alerts')
on conflict (id) do nothing;

notify pgrst, 'reload schema';
