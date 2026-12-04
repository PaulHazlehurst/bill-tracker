-- Hourly checks: turns on the hourly weekday check (/api/cron/hourly).
--
-- Not a numbered database update: it needs YOUR app's web address and YOUR
-- CRON_SECRET, so fill those in below before running it. Run it once in
-- Supabase -> SQL Editor -> New query -> paste -> Run. Safe to run again
-- (for example after changing the address or the secret).
--
-- Why Supabase and not Vercel: Vercel's free plan allows only two daily
-- scheduled jobs. Supabase's scheduler (pg_cron) is free, runs inside your
-- database, and calls the app the same way whichever company hosts it.
--
-- When it runs (Eastern time, roughly; Supabase schedules in UTC):
--   Weekdays: every hour from about 7 a.m. to 9 p.m.
--   Weekends: once a day, mid-morning.
-- The overnight check (06:00 UTC) and the morning alert run still happen on
-- Vercel as before.
--
-- To see it working: Supabase -> Integrations -> Cron -> Jobs, or the app's
-- Data sources page ("Hourly check ... last run").
-- To turn it off: run the three cron.unschedule lines at the bottom alone.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ▼▼▼ Fill these two in ▼▼▼
-- APP_URL: your app's address, no trailing slash, e.g. https://bill-tracker.vercel.app
-- CRON_SECRET: the same value as CRON_SECRET in your hosting settings
do $setup$
declare
  app_url text := 'https://YOUR-APP-ADDRESS';
  cron_secret text := 'YOUR_CRON_SECRET';
  cmd text;
begin
  if app_url like '%YOUR-APP%' or cron_secret = 'YOUR_CRON_SECRET' then
    raise exception 'Fill in app_url and cron_secret at the top of this file first.';
  end if;

  cmd := format(
    $cmd$select net.http_get(url := %L, headers := jsonb_build_object('Authorization', %L), timeout_milliseconds := 60000)$cmd$,
    app_url || '/api/cron/hourly',
    'Bearer ' || cron_secret
  );

  -- Remove earlier copies so running this twice doesn't double the checks.
  perform cron.unschedule(jobname) from cron.job where jobname in ('bill-tracker-hourly-day', 'bill-tracker-hourly-evening', 'bill-tracker-weekend');

  -- 11:05-23:05 UTC Monday-Friday (7 a.m.-7 p.m. EDT / 6 a.m.-6 p.m. EST).
  perform cron.schedule('bill-tracker-hourly-day', '5 11-23 * * 1-5', cmd);
  -- 00:05-01:05 UTC Tuesday-Saturday (the US Monday-Friday evening).
  perform cron.schedule('bill-tracker-hourly-evening', '5 0-1 * * 2-6', cmd);
  -- 14:05 UTC Saturday and Sunday (about 9-10 a.m. Eastern).
  perform cron.schedule('bill-tracker-weekend', '5 14 * * 0,6', cmd);
end
$setup$;

-- To turn the hourly check off, run just these:
-- select cron.unschedule('bill-tracker-hourly-day');
-- select cron.unschedule('bill-tracker-hourly-evening');
-- select cron.unschedule('bill-tracker-weekend');
