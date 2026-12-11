// The numbered database updates in supabase/migrations/, in the order they
// must be run. Each file ends by recording its own id in the
// schema_migrations table, so the Data sources page can compare this list
// with what the database says and show exactly which files are still
// waiting to be run. (tests/migrations.test.ts fails the build if this list
// and the folder ever disagree.)
//
// Safe to import anywhere: no secrets, no I/O.

export type Migration = {
  id: string;
  file: string;
  name: string;
  /** What someone gets once it's run, in plain words. */
  unlocks: string;
};

export const MIGRATIONS: Migration[] = [
  {
    id: "0001",
    file: "supabase/migrations/0001_update_log_and_job_runs.sql",
    name: "Update log and job runs",
    unlocks: "This list of database updates, and a record of every morning run.",
  },
  {
    id: "0002",
    file: "supabase/migrations/0002_week_ahead.sql",
    name: "Week ahead",
    unlocks: "Committee hearings, markups and the House floor schedule on the Week ahead page, and calendar links.",
  },
  {
    id: "0003",
    file: "supabase/migrations/0003_text_changes.sql",
    name: "Text changes",
    unlocks: "Saved comparisons between versions of a bill's text, so they open instantly the second time.",
  },
  {
    id: "0004",
    file: "supabase/migrations/0004_clients.sql",
    name: "Clients and the Monday report",
    unlocks: "The Clients pages and the weekly client report.",
  },
  {
    id: "0005",
    file: "supabase/migrations/0005_drug_affordability_boards.sql",
    name: "Drug affordability boards",
    unlocks: "The Drug boards page: state boards, the drug tracker, new board documents and state bills.",
  },
  {
    id: "0006",
    file: "supabase/migrations/0006_drug_board_accuracy.sql",
    name: "Drug board accuracy",
    unlocks: "Medicare prices beside each drug, what new board documents mention, wording changes on board pages, court cases, and last-checked dates.",
  },
  {
    id: "0007",
    file: "supabase/migrations/0007_team_and_notifications.sql",
    name: "Teams and notifications",
    unlocks: "Team admins and email invitations, names on accounts, the notification bell and push alerts, and closes two team security gaps.",
  },
  {
    id: "0008",
    file: "supabase/migrations/0008_regulation_tracking.sql",
    name: "Following regulations",
    unlocks: "Follow a regulation as a team (Following, Writing a comment, Comment sent) and get reminded before comment periods close.",
  },
  {
    id: "0009",
    file: "supabase/migrations/0009_maryland_bills.sql",
    name: "Maryland bills and hourly alerts",
    unlocks: "Search and track Maryland General Assembly bills with hearing dates, and phone alerts and texts within the hour instead of the next morning.",
  },
  {
    id: "0010",
    file: "supabase/migrations/0010_shared_cache.sql",
    name: "Shared cache of outside data",
    unlocks: "One shared copy of the Congress member list, legislator profiles and recent searches, so pages load faster and congress.gov is asked far less often.",
  },
  {
    id: "0011",
    file: "supabase/migrations/0011_team_positions.sql",
    name: "Team positions",
    unlocks: "One position per bill for the whole team, with who set it and when, instead of one per person.",
  },
  {
    id: "0012",
    file: "supabase/migrations/0012_testimony_deadlines.sql",
    name: "Testimony deadlines",
    unlocks: "Witness sign-up and written testimony deadlines on bill pages, with reminders, in Week ahead and the calendar feed.",
  },
  {
    id: "0013",
    file: "supabase/migrations/0013_bill_owner_and_client_log.sql",
    name: "Bill owners and client activity log",
    unlocks: "Assign each bill to one teammate, and log meetings, calls and testimony per client for the monthly \"What we did for you\" report.",
  },
];

/** Splits the list into what's been run and what hasn't, given the ids the database reports. */
export function migrationStatus(applied: Iterable<string>) {
  const done = new Set(applied);
  return {
    applied: MIGRATIONS.filter((m) => done.has(m.id)),
    pending: MIGRATIONS.filter((m) => !done.has(m.id)),
  };
}
