-- 0013: Who handles each bill, and a log of what you did for each client.
--
-- 1. bill_owners: one teammate handles a bill for the team. That person gets
--    the bill's testimony reminders (instead of everyone tracking it) and a
--    bell / push alert when it's assigned to them.
-- 2. client_activities: meetings, calls, testimony, comments filed and the
--    like, logged per client. They feed the monthly "What we did for you"
--    report. Team-only until you send that report.
--
-- Run in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run more than once.

create table if not exists public.bill_owners (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  bill_id text not null references public.bills(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  primary key (organization_id, bill_id)
);
create index if not exists bill_owners_owner_idx on public.bill_owners (owner_id);

alter table public.bill_owners enable row level security;

drop policy if exists "team reads bill owners" on public.bill_owners;
create policy "team reads bill owners"
  on public.bill_owners for select to authenticated
  using (organization_id = public.current_user_org_id());

-- Anyone on the team can assign, but only to someone on the same team.
drop policy if exists "team assigns bill owners" on public.bill_owners;
create policy "team assigns bill owners"
  on public.bill_owners for insert to authenticated
  with check (organization_id = public.current_user_org_id() and public.user_org_id(owner_id) = organization_id and assigned_by = auth.uid());

drop policy if exists "team reassigns bill owners" on public.bill_owners;
create policy "team reassigns bill owners"
  on public.bill_owners for update to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id() and public.user_org_id(owner_id) = organization_id and assigned_by = auth.uid());

drop policy if exists "team clears bill owners" on public.bill_owners;
create policy "team clears bill owners"
  on public.bill_owners for delete to authenticated
  using (organization_id = public.current_user_org_id());

create table if not exists public.client_activities (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  occurred_on date not null,
  kind text not null check (kind in ('meeting', 'call', 'email', 'testimony', 'comment', 'event', 'other')),
  summary text not null check (length(summary) between 1 and 1000),
  bill_id text references public.bills(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists client_activities_client_idx on public.client_activities (client_id, occurred_on desc);

alter table public.client_activities enable row level security;

-- Same rule as the client's other tables: your team's clients (or your own, solo).
drop policy if exists "team manages client activities" on public.client_activities;
create policy "team manages client activities"
  on public.client_activities for all to authenticated
  using (public.can_access_client(client_id))
  with check (public.can_access_client(client_id));

insert into public.schema_migrations (id, name)
values ('0013', 'Bill owners and client activity log')
on conflict (id) do nothing;

notify pgrst, 'reload schema';
