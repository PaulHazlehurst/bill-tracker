-- 0011: One position per bill for the whole firm.
--
-- Before this, each person had their own position on each bill, so a team
-- could be "split" just because one person never set theirs. Now a team has
-- ONE position per bill, with who set it and when:
--
--   team_positions (organization_id, bill_id, position, set_by, set_at)
--
-- Setting a position anywhere in the app writes here. A trigger copies it
-- onto every teammate's tracked_bills row for that bill, and onto the row of
-- anyone who starts tracking it later, so every page that already reads
-- tracked_bills.position (My bills, Insights, briefings, exports, client
-- reports) shows the firm's position with no other change.
--
-- Existing data: where everyone on a team who set a position agrees, that
-- becomes the team's position. Where people disagree, nothing is chosen for
-- you; Insights still shows "Team is split" until someone sets it once.
-- People not on a team keep their own position exactly as before.
--
-- Run in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run more than once.

create table if not exists public.team_positions (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  bill_id text not null references public.bills(id) on delete cascade,
  position text not null check (position in ('support', 'oppose', 'watching', 'none')),
  set_by uuid references auth.users(id) on delete set null,
  set_at timestamptz not null default now(),
  primary key (organization_id, bill_id)
);
create index if not exists team_positions_bill_idx on public.team_positions (bill_id);

alter table public.team_positions enable row level security;

drop policy if exists "team reads its positions" on public.team_positions;
create policy "team reads its positions"
  on public.team_positions for select to authenticated
  using (organization_id = public.current_user_org_id());

drop policy if exists "team sets its positions" on public.team_positions;
create policy "team sets its positions"
  on public.team_positions for insert to authenticated
  with check (organization_id = public.current_user_org_id() and set_by = auth.uid());

drop policy if exists "team changes its positions" on public.team_positions;
create policy "team changes its positions"
  on public.team_positions for update to authenticated
  using (organization_id = public.current_user_org_id())
  with check (organization_id = public.current_user_org_id() and set_by = auth.uid());

-- Copy a team position onto every current teammate's tracked row.
create or replace function public.spread_team_position()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.tracked_bills t
     set position = new.position
   where t.bill_id = new.bill_id
     and public.user_org_id(t.user_id) = new.organization_id
     and t.position is distinct from new.position;
  return new;
end;
$$;

drop trigger if exists team_positions_spread on public.team_positions;
create trigger team_positions_spread
  after insert or update of position on public.team_positions
  for each row execute function public.spread_team_position();

-- Someone on a team starts tracking a bill: give their row the team's position.
create or replace function public.adopt_team_position()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  org uuid := public.user_org_id(new.user_id);
  p text;
begin
  if org is not null then
    select position into p from public.team_positions where organization_id = org and bill_id = new.bill_id;
    if p is not null then new.position := p; end if;
  end if;
  return new;
end;
$$;

drop trigger if exists tracked_bills_adopt_team_position on public.tracked_bills;
create trigger tracked_bills_adopt_team_position
  before insert on public.tracked_bills
  for each row execute function public.adopt_team_position();

-- Existing data: where a team agrees, record it as the team's position.
insert into public.team_positions (organization_id, bill_id, position, set_by, set_at)
select org, bill_id, min(position), null, now()
from (
  select public.user_org_id(t.user_id) as org, t.bill_id, t.position
  from public.tracked_bills t
  where t.position <> 'none'
) s
where org is not null
group by org, bill_id
having count(distinct position) = 1
on conflict (organization_id, bill_id) do nothing;

insert into public.schema_migrations (id, name)
values ('0011', 'Team positions')
on conflict (id) do nothing;

notify pgrst, 'reload schema';
