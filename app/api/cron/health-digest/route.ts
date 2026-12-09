import { NextResponse, type NextRequest } from "next/server";
import { isQuietNotificationOrg } from "@/lib/quiet-orgs";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotificationEmail } from "@/lib/email";
import { adminEmails } from "@/lib/provisioning-server";
import { canSetUpRobotSites } from "@/lib/billing";
import { loadPostingCoverage } from "@/lib/posting-coverage-load";
import { loadSiteWork } from "@/lib/site-work-waiting-server";
import { isSiteSigninChannel } from "@/lib/site-signin";
import { coverageHealthLines } from "@/lib/posting-coverage";
import { nodeHasBrotliFix } from "@/lib/image-url-import";
import {
  DIGEST_LOCAL_HOUR,
  buildHealthDigest,
  decodoGb,
  robotRowIsProblem,
  portalOutcomeIsProblem,
  torontoDateHour,
  type EmailProblem,
  type HealthInput,
  type ProxyStatus,
} from "@/lib/health-digest";
import type { FormCheckRow } from "@/lib/form-check-health";
import { HOME_LANE_CHANNELS } from "@/lib/robot-heartbeat";

// S720: the daily health email to Noam (lib/health-digest.ts says why).
// Called every 15 minutes by /api/cron/sweep-all; sends once a day, the first
// run at or after 8 AM Toronto, by claiming today's platform_digest_runs row.
//   ?dry=1    gather and return the email, send nothing, claim nothing
//   ?force=1  send now even if today's email went (does not claim)

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const DAY_MS = 86_400_000;
const BREVO_EVENTS = ["hardBounces", "softBounces", "blocked", "invalid", "error", "spam"] as const;
const BREVO_RETRY_MS = 2_000;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  if (req.headers.get("authorization") === `Bearer ${secret}`) return true;
  return false; // S751: header only (a secret in the URL lands in request logs)
}

/**
 * S830c: Decodo's residential subscription (GET /v2/subscriptions). The key
 * lives only in Vercel (DECODO_API_KEY). The API has no Wallet balance, so
 * this reads the GB block in use; lib/health-digest proxyLines says when.
 */
async function decodoProxy(): Promise<ProxyStatus> {
  const key = process.env.DECODO_API_KEY;
  if (!key) return { checked: false, note: "no Decodo key in Vercel" };
  try {
    const res = await fetch("https://api.decodo.com/v2/subscriptions", {
      headers: { Authorization: key, accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!res.ok) return { checked: false, note: `Decodo answered ${res.status}` };
    const body = (await res.json()) as unknown;
    const rows = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
    const row = rows.find((r) => String(r?.service_type ?? "").includes("residential")) ?? rows[0];
    const used = Number(row?.traffic_per_period);
    const limit = Number(row?.traffic_limit);
    if (Number.isFinite(used) && Number.isFinite(limit) && row?.traffic_limit != null) {
      return { checked: true, usedGb: used, limitGb: limit };
    }
    // S840: Pay As You Go has no GB block, so the subscription sends no
    // figures (2026-11-24 email: "Decodo sent no traffic figures"). Read the
    // last 30 days of use from the traffic statistics instead.
    return await decodoTraffic30d(key);
  } catch {
    return { checked: false, note: "Decodo did not answer" };
  }
}

function decodoDate(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

async function decodoTraffic30d(key: string): Promise<ProxyStatus> {
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 86_400_000);
  const res = await fetch("https://api.decodo.com/api/v2/statistics/traffic", {
    method: "POST",
    headers: { Authorization: key, accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      proxyType: "residential_proxies",
      startDate: decodoDate(start),
      endDate: decodoDate(end),
      groupBy: "month",
      limit: 12,
    }),
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  if (!res.ok) return { checked: false, note: `Decodo traffic answered ${res.status}` };
  const body = (await res.json()) as { metadata?: { totals?: { total_rx_tx?: unknown } } };
  const bytes = Number(body?.metadata?.totals?.total_rx_tx);
  if (!Number.isFinite(bytes)) return { checked: false, note: "Decodo sent no traffic figures" };
  return { checked: true, usedGb: decodoGb(bytes), limitGb: null, periodDays: 30 };
}

async function brevoProblems(): Promise<HealthInput["emails"]> {
  const key = process.env.BREVO_API_KEY;
  if (!key) return { checked: false, note: "no Brevo key", problems: [] };
  const problems: EmailProblem[] = [];
  try {
    // S874b: one event at a time, with one retry after a 429. Six calls at once
    // tripped Brevo's rate limit on Dec 9 ("brevo hardBounces 429").
    const lists: EmailProblem[][] = [];
    for (const event of BREVO_EVENTS) {
      lists.push(await (async () => {
        const url = `https://api.brevo.com/v3/smtp/statistics/events?limit=100&days=1&event=${event}`;
        const get = () =>
          fetch(url, {
            headers: { "api-key": key, accept: "application/json" },
            cache: "no-store",
            signal: AbortSignal.timeout(15_000),
          });
        let res = await get();
        if (res.status === 429) {
          await new Promise((r) => setTimeout(r, BREVO_RETRY_MS));
          res = await get();
        }
        if (!res.ok) throw new Error(`brevo ${event} ${res.status}`);
        const json = (await res.json()) as {
          events?: { email?: string; subject?: string; reason?: string; event?: string; date?: string }[];
        };
        // S816f: Brevo's days=1 spans about two calendar days, so one bounce
        // showed in two mornings' emails (demo@ on Nov 17 and 18). Keep only
        // events from the last 24 hours; an event with no date is kept.
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        return (json.events ?? []).filter((e) => !e.date || !(Date.parse(e.date) < cutoff)).map((e) => ({
          event: event as string,
          email: e.email ?? "(unknown)",
          subject: e.subject ?? null,
          reason: e.reason ?? null,
        }));
      })());
    }
    for (const l of lists) problems.push(...l);
    return { checked: true, problems };
  } catch (err) {
    return {
      checked: false,
      note: err instanceof Error ? err.message : "Brevo did not answer",
      problems,
    };
  }
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ ok: false, reason: "service_role_not_configured" });

  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const force = req.nextUrl.searchParams.get("force") === "1";
  const now = new Date();
  const local = torontoDateHour(now);
  if (!dry && !force && local.hour < DIGEST_LOCAL_HOUR) {
    return NextResponse.json({ ok: true, sent: 0, reason: "before_send_hour" });
  }
  if (!dry && !force) {
    const { data: already } = await admin
      .from("platform_digest_runs")
      .select("sent_on")
      .eq("digest", "health")
      .eq("sent_on", local.date)
      .maybeSingle();
    if (already) return NextResponse.json({ ok: true, sent: 0, reason: "already_sent_today" });
  }

  const since = new Date(now.getTime() - DAY_MS).toISOString();
  const { data: orgRows } = await admin
    .from("organizations")
    .select("id, name, plan, posting_addon_active");
  const orgs = new Map<string, { id: string; name: string; robot: boolean }>();
  for (const o of (orgRows ?? []) as {
    id: string;
    name: string | null;
    plan: string | null;
    posting_addon_active: boolean | null;
  }[]) {
    orgs.set(o.id, { id: o.id, name: o.name ?? "Unnamed account", robot: canSetUpRobotSites(o) });
  }
  const orgName = (id: string | null) => (id && orgs.get(id)?.name) || "Unknown account";

  const [sweepsRes, lastSweepRes, portalRes, notesRes, robotRes, sessionRes, emails, appErrRes, proxy] =
    await Promise.all([
      admin.from("sweep_runs").select("ran_at, ok, ran, failed, details").gte("ran_at", since),
      admin.from("sweep_runs").select("ran_at").order("ran_at", { ascending: false }).limit(1).maybeSingle(),
      admin.from("inbound_portal_events").select("organization_id, outcome").gte("received_at", since),
      admin
        .from("leads")
        .select("organization_id, name, notes")
        .gte("created_at", since)
        .ilike("notes", "%Parser notes:%"),
      admin
        .from("distribution_run_items")
        .select("organization_id, channel, publish_status, error_code, error_message")
        .gte("updated_at", since)
        .or("publish_status.in.(rejected,blocked,needs_login,needs_payment),error_code.not.is.null"),
      admin
        .from("distribution_channel_session_status")
        .select("organization_id, channel, alive, last_check_code")
        .eq("alive", false),
      brevoProblems(),
      // S748: page crashes (app_errors, migration 0269). A read error leaves it "not checked".
      // S825c: a dropped connection the page retried by itself (kind network) is not a crash.
      admin.from("app_errors").select("path").gte("at", since).neq("kind", "network").limit(500),
      decodoProxy(),
    ]);
  // S748: keep the crash log to 30 days.
  await admin
    .from("app_errors")
    .delete()
    .lt("at", new Date(Date.now() - 30 * 86_400_000).toISOString())
    .then(
      () => undefined,
      () => undefined,
    );

  const portalCounts = new Map<string, { org: string; outcome: string; count: number }>();
  for (const e of (portalRes.data ?? []) as { organization_id: string | null; outcome: string }[]) {
    if (!portalOutcomeIsProblem(e.outcome)) continue;
    const k = `${e.organization_id}|${e.outcome}`;
    const cur = portalCounts.get(k) ?? { org: orgName(e.organization_id), outcome: e.outcome, count: 0 };
    cur.count++;
    portalCounts.set(k, cur);
  }

  // S859g: the home computer's last check-in and the Rentals.ca posts waiting for it.
  const [beatRes, homeWaitRes, formRes] = await Promise.all([
    admin.from("worker_heartbeats").select("last_seen_at").eq("runner", "home").maybeSingle(),
    admin
      .from("distribution_run_items")
      .select("channel, operator_submit_approved_at")
      .eq("mode", "concierge")
      .eq("publish_status", "needs_operator")
      .is("concierge_claimed_by", null)
      .in("channel", [...HOME_LANE_CHANNELS])
      .not("operator_submit_approved_at", "is", null)
      .limit(100),
    // S862: the daily dark form check, one row per site.
    admin.from("form_checks").select("channel, checked_at, ok, outcome, filled_count, detail").limit(20),
  ]);
  const homeRunner = beatRes.error || homeWaitRes.error
    ? { checked: false, lastSeenAt: null, waiting: [] }
    : {
        checked: true,
        lastSeenAt: (beatRes.data as { last_seen_at: string } | null)?.last_seen_at ?? null,
        waiting: ((homeWaitRes.data ?? []) as { channel: string; operator_submit_approved_at: string }[]).map((r) => ({
          channel: r.channel,
          approvedAt: r.operator_submit_approved_at,
        })),
      };

  const formChecks = formRes.error
    ? { checked: false, rows: [] }
    : { checked: true, rows: (formRes.data ?? []) as FormCheckRow[] };

  const input: HealthInput = {
    now,
    homeRunner,
    formChecks,
    sweeps: (sweepsRes.data ?? []) as HealthInput["sweeps"],
    lastSweepAt: (lastSweepRes.data as { ran_at: string } | null)?.ran_at ?? null,
    appErrors: appErrRes.error ? null : ((appErrRes.data ?? []) as { path: string | null }[]),
    emails,
    proxy,
    portal: [...portalCounts.values()],
    parserNotes: ((notesRes.data ?? []) as { organization_id: string; name: string | null; notes: string }[]).map(
      (l) => ({ org: orgName(l.organization_id), name: l.name, notes: l.notes }),
    ),
    robot: (
      (robotRes.data ?? []) as {
        organization_id: string;
        channel: string;
        publish_status: string | null;
        error_code: string | null;
        error_message: string | null;
      }[]
    )
      // S758: closed_stale and closed_test (lib/health-digest PARKED_ON_PURPOSE).
      // S729: closed_stale is the run-item closer (S728) tidying a dead job on
      // purpose, not a failure. Its first run closed 26 old items and filled
      // the 2026-10-21 digest with 26 false "problems".
      .filter((r) => robotRowIsProblem(r.error_code))
      // S740: only accounts that can robot-post, same rule as signIns below.
      // Growth Test (no Posting add-on) kept two August facebook/kijiji items
      // at needs_login; a Set Live on 2026-10-27 touched updated_at and put
      // them in the 2026-10-28 digest as two "problems" nobody can fix.
      .filter((r) => orgs.get(r.organization_id)?.robot)
      // S751: Noam's own test accounts are not problems anyone has to fix.
      .filter((r) => !isQuietNotificationOrg(r.organization_id))
      .map((r) => ({
      org: orgName(r.organization_id),
      channel: r.channel,
      status: r.publish_status ?? r.error_code,
      error: r.error_message ?? (r.publish_status ? r.error_code : null),
    })),
    // Only accounts that can robot-post (Agile, or the Posting add-on): a test
    // account's dead sign-in is not a problem anyone has to fix.
    signIns: (
      (sessionRes.data ?? []) as { organization_id: string; channel: string; last_check_code: string | null }[]
    )
      .filter((s) => orgs.get(s.organization_id)?.robot && !isQuietNotificationOrg(s.organization_id))
      .map((s) => ({ org: orgName(s.organization_id), channel: s.channel, code: s.last_check_code })),
  };

  // S841g: a signed-out site with nothing waiting there (S841d) is not a
  // problem yet: the ads stay up and the landlord is asked once an ad waits.
  // It still shows on the Sites page. Read only for accounts with a sign-out.
  const workByOrg = new Map<string, Awaited<ReturnType<typeof loadSiteWork>>>();
  const keptSignIns: typeof input.signIns = [];
  const signOutRows = ((sessionRes.data ?? []) as { organization_id: string; channel: string }[]).filter(
    (s) => orgs.get(s.organization_id)?.robot && !isQuietNotificationOrg(s.organization_id),
  );
  for (let i = 0; i < signOutRows.length; i++) {
    const s = signOutRows[i];
    const line = input.signIns[i];
    if (!line) continue;
    if (!isSiteSigninChannel(s.channel)) {
      keptSignIns.push(line);
      continue;
    }
    try {
      if (!workByOrg.has(s.organization_id)) workByOrg.set(s.organization_id, await loadSiteWork(admin, s.organization_id));
      if (workByOrg.get(s.organization_id)![s.channel].waiting) keptSignIns.push(line);
    } catch {
      keptSignIns.push(line); // a read error keeps the line (lean toward telling)
    }
  }
  input.signIns = keptSignIns;

  // S754: available rentals missing from a site the account can post to.
  // Paying accounts only (Posting, or Agile), never Noam's quiet test accounts.
  const coverageGaps: { org: string; lines: string[] }[] = [];
  for (const o of orgs.values()) {
    if (!o.robot || isQuietNotificationOrg(o.id)) continue;
    try {
      const cov = await loadPostingCoverage(admin, o.id, true);
      const lines = coverageHealthLines(cov);
      if (lines.length) coverageGaps.push({ org: o.name, lines });
    } catch {
      // a read error leaves the section out; the sweep line above still reports
    }
  }
  input.coverageGaps = coverageGaps;

  const email = buildHealthDigest({ ...input, serverNode: { version: process.version, fixed: nodeHasBrotliFix(process.version) } });
  if (dry) return NextResponse.json({ ok: true, dry: true, ...email });
  // This route runs inside a sweep, which logs itself only when it finishes.
  // Right after the log table appeared there is no line yet; wait one tick
  // rather than send a false "never ran".
  if (!force && !input.lastSweepAt) {
    return NextResponse.json({ ok: true, sent: 0, reason: "waiting_for_first_sweep_log" });
  }

  if (!force) {
    // Claim today. A second run in the same tick loses the insert and stops.
    const { error: claimErr } = await admin
      .from("platform_digest_runs")
      .insert({ digest: "health", sent_on: local.date });
    if (claimErr) return NextResponse.json({ ok: true, sent: 0, reason: "already_sent_today" });
  }

  const recipients = adminEmails();
  const to = recipients.length > 0 ? recipients : ["hello@vacantless.com"];
  let sent = 0;
  const errors: string[] = [];
  for (const addr of to) {
    const r = await sendNotificationEmail({
      to_email: addr,
      subject: email.subject,
      body: email.body,
      org_name: "Vacantless",
      brand_color: null,
      logo_url: null,
      reply_to_email: null,
    });
    if (r.sent) sent++;
    else errors.push(`${addr}:${r.reason}`);
  }
  return NextResponse.json({ ok: errors.length === 0, sent, problems: email.problems, errors });
}
