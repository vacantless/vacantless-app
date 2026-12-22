import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUserByIdCached } from "@/lib/auth-email-cache";
import { shouldRetrySend } from "@/lib/notify-retry";
import { isQuietNotificationOrg } from "@/lib/quiet-orgs";
import { sendOrgNotification } from "@/lib/notifications-server";
import { isEventEnabled, type NotificationSettingRow } from "@/lib/notifications";
import { resolveIncidentNotifyEmails, type NotifyMember } from "@/lib/incident-reports";
import { followUpMessage, followUpsForSweep, localHour, rotateAccounts, SWEEP_END_HOUR_NOT_FIXED, SWEEP_START_HOUR } from "@/lib/visit-outcome-followup";
import { claimFollowUps, loadContractorFollowUps, releaseFollowUps } from "@/lib/visit-outcome-server";

// S882c: the contractor follow-up sweep. It tells the LANDLORD, and only the
// landlord, what a repair is waiting on them for:
//   - a booked visit day passed with no result recorded (from the next morning),
//   - the day a part was expected has passed (once),
//   - a tenant answered "Is it fixed?" with no (at once).
// One message per account per run. No trade and no tenant is ever contacted
// from here, nothing is dispatched and no quote is approved.
//
// Hours are the account's own clock: 8 am to 8 pm, and to 9 pm for "not
// fixed". Each follow-up has a stable key (lib/visit-outcome-followup.ts). The
// keys are CLAIMED in the visit's history before the send, so two runs at once
// send one message; if the send reaches nobody the claim is given back and the
// next run tries again. The switch is the "A repair needs you" message on
// Every message we send (dispatch.followup.operator, on by default).
// No migration: it reads and writes columns that already exist.
// ?dry=1 lists what would go, claiming and sending nothing. ?org=<id> runs one account.

export const maxDuration = 60;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com";
const EVENT_KEY = "dispatch.followup.operator";
const MAX_RECIPIENTS = 10;
const TIME_BUDGET_MS = 40_000;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

type OrgRow = {
  id: string;
  name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  reply_to_email: string | null;
  public_contact_email: string | null;
  booking_timezone: string | null;
};

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const onlyOrg = req.nextUrl.searchParams.get("org");
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ ok: false, reason: "service_role_not_configured" });
  const now = new Date();
  const nowIso = now.toISOString();
  const summary = { ok: true, dry, orgs: 0, sent: 0, skipped: 0, failed: 0, notReached: 0, details: [] as Record<string, unknown>[] };

  // Only accounts with an open repair job have anything to follow up.
  let jobQuery = admin.from("work_orders").select("organization_id").in("status", ["open", "assigned", "in_progress"]).limit(5000);
  if (onlyOrg) jobQuery = jobQuery.eq("organization_id", onlyOrg);
  const { data: openJobs, error: jobErr } = await jobQuery;
  if (jobErr) return NextResponse.json({ ok: false, reason: jobErr.message }, { status: 500 });
  const orgIds = [...new Set(((openJobs ?? []) as { organization_id: string }[]).map((r) => r.organization_id))];
  if (orgIds.length === 0) return NextResponse.json(summary);

  const { data: orgRows, error: orgErr } = await admin
    .from("organizations")
    .select("id, name, brand_color, logo_url, reply_to_email, public_contact_email, booking_timezone")
    .in("id", orgIds);
  if (orgErr) return NextResponse.json({ ok: false, reason: orgErr.message }, { status: 500 });

  // Accounts that switched the message off are skipped before anything is claimed.
  const { data: offRows, error: offErr } = await admin
    .from("notification_settings")
    .select("organization_id, event_key, enabled, subject_template, body_template, recipients, accent_color")
    .eq("event_key", EVENT_KEY)
    .in("organization_id", orgIds);
  if (offErr) return NextResponse.json({ ok: false, reason: offErr.message }, { status: 500 });
  const settingByOrg = new Map(((offRows ?? []) as (NotificationSettingRow & { organization_id: string })[]).map((r) => [r.organization_id, r]));

  const startedMs = Date.now();
  // Sorted by id with the start moved on each quarter-hour, so a run that stops
  // early does not leave the same accounts unreached every time.
  const queue = rotateAccounts((orgRows ?? []) as OrgRow[], now.getTime());
  for (const org of queue) {
    // Time budget: no new account is started after 40 seconds. The rest wait for the next run.
    if (Date.now() - startedMs > TIME_BUDGET_MS) {
      summary.notReached = queue.length - summary.orgs;
      summary.details.push({ stopped: "time_budget", after_orgs: summary.orgs, not_reached: summary.notReached });
      break;
    }
    summary.orgs++;
    try {
      // A quiet account gets no message, so its follow-ups are not claimed either:
      // nothing is used up silently. They stay on What's open.
      if (isQuietNotificationOrg(org.id)) {
        summary.skipped++;
        summary.details.push({ org: org.id, skipped: "quiet_org" });
        continue;
      }
      if (!isEventEnabled(settingByOrg.get(org.id) ?? null)) {
        summary.skipped++;
        summary.details.push({ org: org.id, skipped: "message_off" });
        continue;
      }
      const tz = org.booking_timezone || "America/Toronto";
      const hour = localHour(now, tz);
      if (hour < SWEEP_START_HOUR || hour >= SWEEP_END_HOUR_NOT_FIXED) {
        summary.details.push({ org: org.id, skipped: "outside_hours" });
        continue;
      }
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
      const all = await loadContractorFollowUps(admin, org.id, today, now.getTime());
      const due = followUpsForSweep(all, hour, today);
      if (due.length === 0) continue;
      if (dry) {
        summary.sent++;
        summary.details.push({ org: org.id, would_send: due.map((f) => f.key) });
        continue;
      }

      // Claim first. Only what this run newly claimed is sent.
      const claimed = await claimFollowUps(admin, org.id, due, nowIso);
      if (claimed.length === 0) {
        summary.skipped++;
        continue;
      }

      const { data: memberRows } = await admin.from("memberships").select("user_id, role").eq("organization_id", org.id);
      const members: NotifyMember[] = [];
      for (const m of (memberRows ?? []) as { user_id: string; role: string }[]) {
        const { data: u } = await getUserByIdCached(admin, m.user_id);
        members.push({ role: m.role, email: u?.user?.email ?? null });
      }
      const operatorFallback = resolveIncidentNotifyEmails(members, [org.reply_to_email, org.public_contact_email]).slice(0, MAX_RECIPIENTS);

      const message = followUpMessage(claimed);
      const dashboardUrl = `${APP_URL}/dashboard/maintenance`;
      let result: Awaited<ReturnType<typeof sendOrgNotification>> | null = null;
      try {
        result = await sendOrgNotification({
          client: admin,
          org: { id: org.id, name: org.name, brand_color: org.brand_color, logo_url: org.logo_url, reply_to_email: org.reply_to_email },
          eventKey: EVENT_KEY,
          operatorFallback,
          vars: {
            org_name: org.name ?? "Your team",
            property_address: "",
            repair_count: message.count,
            items: message.itemsText,
            dashboard_url: dashboardUrl,
          },
          action: { label: "Open Repairs", url: dashboardUrl },
        });
      } catch {
        result = null;
      }
      if (shouldRetrySend(result)) {
        // Nobody got it: give the claim back so the next run tries again.
        const released = await releaseFollowUps(admin, org.id, claimed, new Date().toISOString());
        summary.failed++;
        summary.details.push({ org: org.id, not_sent: "delivery_failed", will_retry: released, keys: claimed.map((f) => f.key) });
        continue;
      }
      summary.sent++;
      summary.details.push({ org: org.id, sent: claimed.map((f) => f.key), skipped: result?.skipped ?? null });
    } catch (e) {
      summary.failed++;
      summary.details.push({ org: org.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  // A failed send or an account that threw makes the run not ok, so the health check sees it.
  // So is a run that ran out of time: the accounts it did not reach are counted.
  summary.ok = summary.failed === 0 && summary.notReached === 0;
  return NextResponse.json(summary);
}
