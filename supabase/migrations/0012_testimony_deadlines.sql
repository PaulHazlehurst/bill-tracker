-- 0012: Testimony and witness sign-up deadlines, with reminders.
--
-- LegiScan doesn't publish when a Maryland committee's witness sign-up or
-- written testimony is due, so the team adds it by hand on the bill page
-- (one click from a hearing). Everyone on the team sees it; the hourly check
-- reminds people the business day before and the morning it's due (bell,
-- phone push and email); it shows in Week ahead and the calendar feed.
--
-- Works for any bill, though it's offered on Maryland bill pages.
--
-- Run in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run more than once.

create table if not exists public.testimony_deadlines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,   -- for people not on a team
  bill_id text not null references public.bills(id) on delete cascade,
  kind text not null default 'written' check (kind in ('written', 'sign_up', 'other')),
  hearing_date date,
  due_date date not null,
  due_time text,                       -- as the committee writes it, e.g. "3:00 PM"
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references auth.users(id) on delete set null,
  check (organization_id is not null or user_id is not null)
);
create index if not exists testimony_deadlines_due_idx on public.testimony_deadlines (due_date) where done_at is null;
create index if not exists testimony_deadlines_bill_idx on public.testimony_deadlines (bill_id);

alter table public.testimony_deadlines enable row level security;

drop policy if exists "team reads its testimony deadlines" on public.testimony_deadlines;
create policy "team reads its testimony deadlines"
  on public.testimony_deadlines for select to authenticated
  using ((organization_id is not null and organization_id = public.current_user_org_id()) or (organization_id is null and user_id = auth.uid()));

drop policy if exists "team adds testimony deadlines" on public.testimony_deadlines;
create policy "team adds testimony deadlines"
  on public.testimony_deadlines for insert to authenticated
  with check (
    created_by = auth.uid()
    and ((organization_id is not null and organization_id = public.current_user_org_id()) or (organization_id is null and user_id = auth.uid()))
  );

drop policy if exists "team edits its testimony deadlines" on public.testimony_deadlines;
create policy "team edits its testimony deadlines"
  on public.testimony_deadlines for update to authenticated
  using ((organization_id is not null and organization_id = public.current_user_org_id()) or (organization_id is null and user_id = auth.uid()))
  with check ((organization_id is not null and organization_id = public.current_user_org_id()) or (organization_id is null and user_id = auth.uid()));

drop policy if exists "team removes its testimony deadlines" on public.testimony_deadlines;
create policy "team removes its testimony deadlines"
  on public.testimony_deadlines for delete to authenticated
  using ((organization_id is not null and organization_id = public.current_user_org_id()) or (organization_id is null and user_id = auth.uid()));

insert into public.schema_migrations (id, name)
values ('0012', 'Testimony deadlines')
on conflict (id) do nothing;

notify pgrst, 'reload schema';
