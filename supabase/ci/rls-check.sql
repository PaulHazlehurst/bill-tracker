-- Security checks for the Clients tables: people only ever see their own
-- team's clients, and can't plant one in another team. Run after every SQL
-- file by supabase/ci/run-all.sh. Fails loudly (raises) on any leak.

-- Two teams with one person each, plus someone on no team.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@team-a.test'),
  ('00000000-0000-0000-0000-00000000000b', 'b@team-b.test'),
  ('00000000-0000-0000-0000-00000000000c', 'c@solo.test')
on conflict do nothing;
insert into public.organizations (id, name) values
  ('10000000-0000-0000-0000-00000000000a', 'Team A'),
  ('10000000-0000-0000-0000-00000000000b', 'Team B')
on conflict do nothing;
insert into public.profiles (id, email, organization_id) values
  ('00000000-0000-0000-0000-00000000000a', 'a@team-a.test', '10000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-00000000000b', 'b@team-b.test', '10000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-00000000000c', 'c@solo.test', null)
on conflict do nothing;
insert into public.bills (id, congress, bill_type, bill_number, title) values ('hr-1-119', 119, 'hr', 1, 'Test bill') on conflict do nothing;

-- Team B's client, created with the admin key.
insert into public.clients (id, organization_id, name) values ('20000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', 'B''s client') on conflict do nothing;
insert into public.client_bills (client_id, bill_id) values ('20000000-0000-0000-0000-00000000000b', 'hr-1-119') on conflict do nothing;
insert into public.client_recipients (client_id, email) values ('20000000-0000-0000-0000-00000000000b', 'secret@client-b.test') on conflict do nothing;

do $$
declare n int;
begin
  -- As Team A's member.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;

  select count(*) into n from public.clients;            if n <> 0 then raise exception 'LEAK: team A sees % of team B''s clients', n; end if;
  select count(*) into n from public.client_bills;       if n <> 0 then raise exception 'LEAK: team A sees team B''s client bills'; end if;
  select count(*) into n from public.client_recipients;  if n <> 0 then raise exception 'LEAK: team A sees team B''s recipients'; end if;

  begin
    insert into public.clients (organization_id, name) values ('10000000-0000-0000-0000-00000000000b', 'planted');
    raise exception 'LEAK: team A created a client inside team B';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.client_recipients (client_id, email) values ('20000000-0000-0000-0000-00000000000b', 'x@y.z');
    raise exception 'LEAK: team A added a recipient to team B''s client';
  exception when insufficient_privilege then null;
  end;

  insert into public.clients (organization_id, name) values ('10000000-0000-0000-0000-00000000000a', 'A''s client');
  select count(*) into n from public.clients;            if n <> 1 then raise exception 'team A should see exactly its own client, saw %', n; end if;
  select count(*) into n from public.committee_meetings; -- readable, no error
  reset role;
end $$;

do $$
declare n int;
begin
  -- Someone on no team keeps clients to themselves.
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  insert into public.clients (user_id, name) values ('00000000-0000-0000-0000-00000000000c', 'Solo client');
  select count(*) into n from public.clients;  if n <> 1 then raise exception 'solo user should see only their client, saw %', n; end if;
  insert into public.calendar_feeds (user_id) values ('00000000-0000-0000-0000-00000000000c');
  reset role;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  set local role authenticated;
  select count(*) into n from public.calendar_feeds; if n <> 0 then raise exception 'LEAK: someone else''s calendar link is visible'; end if;
  reset role;
end $$;

-- Drug boards: shared with everyone signed in, never with the public, and
-- nobody can write history under someone else's name.
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  set local role anon;
  select count(*) into n from public.drug_boards;   if n <> 0 then raise exception 'LEAK: signed-out visitors can read drug boards'; end if;
  select count(*) into n from public.board_drugs;   if n <> 0 then raise exception 'LEAK: signed-out visitors can read the drug tracker'; end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into n from public.drug_boards;   if n < 7 then raise exception 'signed-in users should see the boards, saw %', n; end if;
  begin
    insert into public.board_drug_changes (board_drug_id, changed_by, summary)
    values ('c0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-00000000000b', 'forged');
    raise exception 'LEAK: wrote drug history as someone else';
  exception when insufficient_privilege then null;
  end;
  insert into public.board_drug_changes (board_drug_id, changed_by, summary)
  values ('c0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-00000000000a', 'ok');
  begin
    update public.profiles set drug_board_alerts = true where id = '00000000-0000-0000-0000-00000000000b';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'LEAK: changed someone else''s email setting'; end if;
  end;
  reset role;
end $$;
delete from public.board_drug_changes where summary = 'ok';

-- Teams and notifications: no peeking at other teams or their invite codes,
-- no joining or promoting yourself, and alerts stay private.
insert into public.notifications (user_id, kind, title) values ('00000000-0000-0000-0000-00000000000b', 'test', 'for B only');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ('00000000-0000-0000-0000-00000000000b', 'https://push.test/b', 'k', 'a') on conflict do nothing;
insert into public.team_invites (organization_id, email) values ('10000000-0000-0000-0000-00000000000a', 'new@team-a.test');
insert into public.app_secrets (key, value) values ('test-secret', 'shh') on conflict do nothing;
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'anon', true);
  set local role anon;
  select count(*) into n from public.organizations;  if n <> 0 then raise exception 'LEAK: signed-out visitors can list teams (and their invite codes)'; end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into n from public.organizations where id = '10000000-0000-0000-0000-00000000000b';
  if n <> 0 then raise exception 'LEAK: team A can read team B (and its invite code)'; end if;
  select count(*) into n from public.organizations;  if n <> 1 then raise exception 'team A should see its own team, saw %', n; end if;
  select count(*) into n from public.notifications;   if n <> 0 then raise exception 'LEAK: saw someone else''s notifications'; end if;
  select count(*) into n from public.push_subscriptions; if n <> 0 then raise exception 'LEAK: saw someone else''s devices'; end if;
  select count(*) into n from public.app_secrets;     if n <> 0 then raise exception 'LEAK: a signed-in user can read server secrets'; end if;
  select count(*) into n from public.team_invites;    if n <> 0 then raise exception 'LEAK: a non-admin can see the team''s invitations'; end if;
  begin
    update public.profiles set organization_id = '10000000-0000-0000-0000-00000000000b' where id = '00000000-0000-0000-0000-00000000000a';
    raise exception 'LEAK: moved themselves into another team';
  exception when raise_exception then
    if sqlerrm like 'LEAK%' then raise; end if;
  end;
  begin
    update public.profiles set team_role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
    raise exception 'LEAK: made themselves an admin';
  exception when raise_exception then
    if sqlerrm like 'LEAK%' then raise; end if;
  end;
  begin
    update public.organizations set name = 'Renamed by a member' where id = '10000000-0000-0000-0000-00000000000a';
    raise exception 'LEAK: a non-admin renamed the team';
  exception when raise_exception then
    if sqlerrm like 'LEAK%' then raise; end if;
  end;
  begin
    insert into public.notifications (user_id, kind, title) values ('00000000-0000-0000-0000-00000000000b', 'test', 'spoofed');
    raise exception 'LEAK: created a notification for someone else';
  exception when insufficient_privilege then null;
  end;
  -- Assigning a task to someone outside your team doesn't reach them.
  insert into public.bill_workspace_items (organization_id, bill_id, kind, body, assigned_to)
    values ('10000000-0000-0000-0000-00000000000a', 'hr-1-119', 'task', 'Phish', '00000000-0000-0000-0000-00000000000b');
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);
  set local role authenticated;
  insert into public.bill_workspace_items (user_id, bill_id, kind, body, assigned_to)
    values ('00000000-0000-0000-0000-00000000000c', 'hr-1-119', 'task', 'Phish', '00000000-0000-0000-0000-00000000000b');
  reset role;
  select count(*) into n from public.notifications where user_id = '00000000-0000-0000-0000-00000000000b';
  if n <> 1 then raise exception 'LEAK: a task assigned across teams notified someone outside the team'; end if;
  delete from public.bill_workspace_items where body = 'Phish';

  -- Once A is an admin (set by the server), A sees the team's invitations.
  update public.profiles set team_role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into n from public.team_invites;    if n <> 1 then raise exception 'an admin should see their team''s invitation, saw %', n; end if;
  update public.organizations set allow_code_join = false where id = '10000000-0000-0000-0000-00000000000a';
  reset role;
  update public.profiles set team_role = 'member' where id = '00000000-0000-0000-0000-00000000000a';
  update public.organizations set allow_code_join = true where id = '10000000-0000-0000-0000-00000000000a';
end $$;
delete from public.notifications;
delete from public.push_subscriptions;
delete from public.team_invites;
delete from public.app_secrets where key = 'test-secret';

-- Following regulations: the status is shared with the team, and the name
-- on it is always whoever actually changed it.
insert into public.regulations (id, title) values ('2026-test', 'Test rule') on conflict do nothing;
insert into public.prospective_regulations (id, organization_id, regulation_id, matched_topic)
  values ('30000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '2026-test', 'rural') on conflict do nothing;
do $$
declare r record;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  update public.prospective_regulations set status = 'following', status_by = '00000000-0000-0000-0000-00000000000b' where id = '30000000-0000-0000-0000-00000000000a';
  reset role;
  select status, status_by into r from public.prospective_regulations where id = '30000000-0000-0000-0000-00000000000a';
  if r.status <> 'following' then raise exception 'a team member should be able to follow a regulation'; end if;
  if r.status_by is distinct from '00000000-0000-0000-0000-00000000000a'::uuid then raise exception 'LEAK: put someone else''s name on a status change'; end if;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
  set local role authenticated;
  update public.prospective_regulations set status = 'commented' where id = '30000000-0000-0000-0000-00000000000a';
  reset role;
  select status into r from public.prospective_regulations where id = '30000000-0000-0000-0000-00000000000a';
  if r.status <> 'following' then raise exception 'LEAK: another team changed our regulation status'; end if;
end $$;
delete from public.prospective_regulations where id = '30000000-0000-0000-0000-00000000000a';
delete from public.regulations where id = '2026-test';

-- Maryland bill list (0009): anyone signed in can read it, nobody can write it.
insert into public.md_bills (legiscan_bill_id, bill_id, bill_number, session_year, title, change_hash)
values (1, 'mdhb-1-2027', 'HB 1', 2027, 'Test Maryland bill', 'x') on conflict do nothing;
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into n from public.md_bills;
  if n <> 1 then raise exception 'Signed-in users should see the Maryland bill list (saw %)', n; end if;
  begin
    insert into public.md_bills (legiscan_bill_id, bill_id, bill_number, session_year, title, change_hash)
    values (2, 'mdhb-2-2027', 'HB 2', 2027, 'planted', 'y');
    raise exception 'LEAK: a signed-in user could add to the Maryland bill list';
  exception when insufficient_privilege then null;
  end;
  update public.md_bills set title = 'changed' where legiscan_bill_id = 1;
  reset role;
  if (select title from public.md_bills where legiscan_bill_id = 1) <> 'Test Maryland bill' then
    raise exception 'LEAK: a signed-in user could change the Maryland bill list';
  end if;
end $$;
delete from public.md_bills where legiscan_bill_id = 1;

-- Team positions: one per bill per team; nobody reads or sets another team's,
-- and setting one copies it onto every teammate's tracked row.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a2', 'a2@team-a.test') on conflict do nothing;
insert into public.profiles (id, email, organization_id) values ('00000000-0000-0000-0000-0000000000a2', 'a2@team-a.test', '10000000-0000-0000-0000-00000000000a') on conflict do nothing;
insert into public.tracked_bills (bill_id, user_id) values ('hr-1-119', '00000000-0000-0000-0000-00000000000a'), ('hr-1-119', '00000000-0000-0000-0000-0000000000a2'), ('hr-1-119', '00000000-0000-0000-0000-00000000000b') on conflict do nothing;
insert into public.team_positions (organization_id, bill_id, position) values ('10000000-0000-0000-0000-00000000000b', 'hr-1-119', 'oppose') on conflict (organization_id, bill_id) do update set position = 'oppose';
do $$
declare n int; p text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into n from public.team_positions; if n <> 0 then raise exception 'LEAK: team A sees team B''s positions'; end if;
  begin
    insert into public.team_positions (organization_id, bill_id, position, set_by) values ('10000000-0000-0000-0000-00000000000b', 'hr-1-119', 'support', '00000000-0000-0000-0000-00000000000a');
    raise exception 'LEAK: team A set team B''s position';
  exception when insufficient_privilege then null;
  end;
  insert into public.team_positions (organization_id, bill_id, position, set_by) values ('10000000-0000-0000-0000-00000000000a', 'hr-1-119', 'support', '00000000-0000-0000-0000-00000000000a')
    on conflict (organization_id, bill_id) do update set position = excluded.position, set_by = excluded.set_by;
  reset role;
  select position into p from public.tracked_bills where user_id = '00000000-0000-0000-0000-0000000000a2' and bill_id = 'hr-1-119';
  if p <> 'support' then raise exception 'team position did not reach a teammate (got %)', p; end if;
  select position into p from public.tracked_bills where user_id = '00000000-0000-0000-0000-00000000000b' and bill_id = 'hr-1-119';
  if p <> 'oppose' then raise exception 'team A''s position changed team B''s row (got %)', p; end if;
end $$;
delete from public.tracked_bills where bill_id = 'hr-1-119';
delete from public.team_positions;

-- Testimony deadlines: a team sees and edits only its own.
insert into public.testimony_deadlines (organization_id, bill_id, due_date) values ('10000000-0000-0000-0000-00000000000b', 'hr-1-119', '2027-02-01');
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into n from public.testimony_deadlines; if n <> 0 then raise exception 'LEAK: team A sees team B''s testimony deadlines'; end if;
  begin
    insert into public.testimony_deadlines (organization_id, bill_id, due_date, created_by) values ('10000000-0000-0000-0000-00000000000b', 'hr-1-119', '2027-02-02', '00000000-0000-0000-0000-00000000000a');
    raise exception 'LEAK: team A added a deadline to team B';
  exception when insufficient_privilege then null;
  end;
  insert into public.testimony_deadlines (organization_id, bill_id, due_date, created_by) values ('10000000-0000-0000-0000-00000000000a', 'hr-1-119', '2027-02-03', '00000000-0000-0000-0000-00000000000a');
  select count(*) into n from public.testimony_deadlines; if n <> 1 then raise exception 'team A should see exactly its own deadline, saw %', n; end if;
  update public.testimony_deadlines set note = 'x';  -- touches only A's row
  reset role;
  if (select count(*) from public.testimony_deadlines where note = 'x') <> 1 then raise exception 'LEAK: team A edited team B''s deadline'; end if;
end $$;
delete from public.testimony_deadlines;

-- Bill owners: only someone on your own team, only your team sees it.
-- Client activity log: same as the client's other tables.
do $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  begin
    insert into public.bill_owners (organization_id, bill_id, owner_id, assigned_by) values ('10000000-0000-0000-0000-00000000000a', 'hr-1-119', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000a');
    raise exception 'LEAK: team A assigned a bill to someone on team B';
  exception when insufficient_privilege then null;
  end;
  insert into public.bill_owners (organization_id, bill_id, owner_id, assigned_by) values ('10000000-0000-0000-0000-00000000000a', 'hr-1-119', '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a');
  begin
    insert into public.client_activities (client_id, occurred_on, kind, summary) values ('20000000-0000-0000-0000-00000000000b', '2027-01-10', 'call', 'planted');
    raise exception 'LEAK: team A logged activity on team B''s client';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
  set local role authenticated;
  select count(*) into n from public.bill_owners; if n <> 0 then raise exception 'LEAK: team B sees team A''s bill owners'; end if;
  insert into public.client_activities (client_id, occurred_on, kind, summary) values ('20000000-0000-0000-0000-00000000000b', '2027-01-10', 'meeting', 'B met the client');
  reset role;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
  set local role authenticated;
  select count(*) into n from public.client_activities; if n <> 0 then raise exception 'LEAK: team A sees team B''s client log'; end if;
  reset role;
end $$;
delete from public.bill_owners;
delete from public.client_activities;

-- Leave the throwaway database as it was.
delete from public.clients;
delete from public.calendar_feeds;
select 'Security checks passed' as result;
