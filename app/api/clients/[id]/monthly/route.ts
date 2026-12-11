import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { createClient } from "@/lib/supabase/server";
import { CLIENT_COLUMNS, firmNameFor, loadClientBills, type ClientRow } from "@/lib/clientReportData";
import { buildMonthlyReport, monthRange, monthlyEmail, type Activity } from "@/lib/clientMonthly";

export const maxDuration = 30;

async function load(supabase: any, clientId: string, month: string) {
  const range = monthRange(month);
  if (!range) return { error: "That isn't a month." as const };
  const { data: client } = await supabase.from("clients").select(CLIENT_COLUMNS).eq("id", clientId).maybeSingle();
  if (!client) return { error: "Client not found." as const };
  const bills = await loadClientBills(supabase, clientId);
  const ids = bills.map((b) => b.billId);
  const [{ data: acts, error: actsError }, { data: ev }] = await Promise.all([
    supabase.from("client_activities").select("id, occurred_on, kind, summary, bill_id").eq("client_id", clientId).gte("occurred_on", range.from).lte("occurred_on", range.to),
    ids.length
      ? supabase.from("bill_events").select("bill_id, event_type, summary, occurred_at, action_date").in("bill_id", ids).gte("occurred_at", `${range.from}T00:00:00Z`).lte("occurred_at", `${range.to}T23:59:59Z`).limit(500)
      : Promise.resolve({ data: [] }),
  ]);
  const report = buildMonthlyReport({
    clientName: client.name,
    firmName: await firmNameFor(supabase, client),
    month,
    activities: (acts as Activity[]) ?? [],
    bills,
    events: ((ev as any[]) ?? []).map((e) => ({ billId: e.bill_id, type: e.event_type, summary: e.summary, date: e.action_date ?? e.occurred_at })),
  });
  return { client: client as ClientRow, report, ready: !actsError };
}

// GET ?month=YYYY-MM - the "What we did for you" report for that month.
export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const out = await load(supabase, id, req.nextUrl.searchParams.get("month") ?? "");
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: 404 });
  return NextResponse.json({ report: out.report, ready: out.ready });
}

// POST { month, test?: boolean } - emails it to the client's report list (or just you, for a test).
export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) return NextResponse.json({ error: "Email isn't set up yet. Add the Resend settings in Vercel first." }, { status: 400 });

  const { month, test } = await req.json().catch(() => ({}));
  const out = await load(supabase, id, String(month ?? ""));
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: 404 });

  let to: string[];
  if (test) to = user.email ? [user.email] : [];
  else {
    const { data } = await supabase.from("client_recipients").select("email").eq("client_id", id);
    to = ((data as any[]) ?? []).map((r) => r.email);
  }
  to = Array.from(new Set(to.filter((e) => /.+@.+\..+/.test(e))));
  if (!to.length) return NextResponse.json({ error: test ? "Your account has no email address." : "Add at least one person to the client's report list first." }, { status: 400 });

  let replyTo: string | undefined;
  if (out.client.lead_user_id) {
    const { data: lead } = await supabase.from("profiles").select("email").eq("id", out.client.lead_user_id).maybeSingle();
    replyTo = lead?.email ?? undefined;
  }
  const email = monthlyEmail(out.report, { replyName: replyTo ?? null });
  const resend = new Resend(process.env.RESEND_API_KEY);
  const failures: string[] = [];
  for (const address of to) {
    const { error } = await resend.emails.send({ from: process.env.RESEND_FROM_EMAIL, to: address, replyTo, subject: test ? `[Test] ${email.subject}` : email.subject, html: email.html, text: email.text });
    if (error) failures.push(address);
  }
  const sentTo = to.filter((a) => !failures.includes(a));
  if (!sentTo.length) return NextResponse.json({ error: "The report didn't send. Try again in a minute." }, { status: 502 });
  return NextResponse.json({ ok: true, sentTo });
}
