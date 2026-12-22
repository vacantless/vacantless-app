// S882d: the reads, claims and sends behind late rent monitoring (lib/late-rent).
// Server only. The notice goes to the LANDLORD. Nothing here writes to a
// tenant, starts a payment or changes one.
//
// One notice per lease, month and stage, safe when the sweep runs every 15
// minutes, twice at once, or after a restart: the row in late_rent_notices is
// CLAIMED first (its primary key lets one run win), then the message is sent,
// then the row is stamped sent. A send that failed gives the claim back, so
// the next run tries again and nothing is ever marked told when nobody was.
//
// Every query carries the account id. Every write checks its error.
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getUserByIdCached } from "@/lib/auth-email-cache";
import type { NotifyMember } from "@/lib/incident-reports";
import { resolveLeadNotifyEmails } from "@/lib/leads-notify";
import { shouldRetrySend } from "@/lib/notify-retry";
import { getNotificationEvent, isDripEnqueueEnabled, type NotificationSettingRow } from "@/lib/notifications";
import { sendOrgNotification } from "@/lib/notifications-server";
import { isQuietNotificationOrg } from "@/lib/quiet-orgs";
import { shiftMonth, type WhoPaid } from "@/lib/who-paid";
import { loadWhoPaid } from "@/lib/who-paid-server";
import {
  LATE_RENT_DEFAULTS,
  LATE_RENT_EVENT_KEY,
  LATE_RENT_FIRST_DAY_MIN,
  LATE_RENT_LOOK_HOURS,
  LATE_RENT_MONITORING_SINCE,
  LATE_RENT_STALE_CLAIM_MINUTES,
  LATE_RENT_SWEEP_REGISTERED,
  cleanLateRentSettings,
  decideLateRent,
  inLateRentSendWindow,
  lateRentMessage,
  planLateRentRun,
  torontoDay,
  torontoNow,
  type LateRentBankCredit,
  type LateRentDecision,
  type LateRentHistoryRow,
  type LateRentReturnRow,
  LATE_RENT_CARRY_MONTHS,
  type LateRentMark,
  type LateRentSettings,
} from "@/lib/late-rent";

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com").replace(/\/+$/, "");
const MAX_RECIPIENTS = 10;

/** The account's late rent settings. Defaults when migration 0378 is not applied yet. */
export async function loadLateRentSettings(client: SupabaseClient, orgId: string): Promise<{ settings: LateRentSettings; ready: boolean }> {
  const { data, error } = await client
    .from("organizations")
    .select("late_rent_enabled,late_rent_first_day,late_rent_second_after_days")
    .eq("id", orgId)
    .maybeSingle();
  if (error || !data) return { settings: { ...LATE_RENT_DEFAULTS }, ready: false };
  return { settings: cleanLateRentSettings(data as Record<string, unknown>), ready: true };
}

type MarkRow = { tenancy_id: string; period_month: string; stage: string; sent_at: string | null; send_started_at: string | null; claimed_at: string | null };

/**
 * Marks for an account from `fromMonth` on. `ready` is false when the table is
 * not there yet. A notice whose send began but was never confirmed counts as
 * sent (it is never sent again by itself) and is flagged; `needsLook` counts
 * those once they are older than the stale-claim time.
 */
export async function loadLateRentMarks(
  client: SupabaseClient,
  orgId: string,
  fromMonth: string,
  nowMs: number = Date.now(),
): Promise<{ marks: LateRentMark[]; ready: boolean; needsLook: number }> {
  const { data, error } = await client
    .from("late_rent_notices")
    .select("tenancy_id,period_month,stage,sent_at,send_started_at,claimed_at")
    .eq("organization_id", orgId)
    .gte("period_month", fromMonth)
    .limit(5000);
  if (error) return { marks: [], ready: false, needsLook: 0 };
  const rows = ((data ?? []) as MarkRow[]).filter((r) => r.stage === "first" || r.stage === "second" || r.stage === "in_hand");
  const stale = nowMs - LATE_RENT_STALE_CLAIM_MINUTES * 60_000;
  return {
    ready: true,
    // Reported for a day, then it no longer fails the sweep: the page keeps saying "not confirmed".
    needsLook: rows.filter(
      (r) =>
        r.stage !== "in_hand" &&
        !r.sent_at &&
        !!r.send_started_at &&
        Date.parse(r.send_started_at) < stale &&
        Date.parse(r.send_started_at) >= nowMs - LATE_RENT_LOOK_HOURS * 3_600_000,
    ).length,
    marks: rows.map((r) => ({
      tenancyId: r.tenancy_id,
      month: String(r.period_month).slice(0, 10),
      stage: r.stage as LateRentMark["stage"],
      sentOn: torontoDay(r.sent_at ?? (r.stage === "in_hand" ? null : r.send_started_at)),
      markedOn: torontoDay(r.claimed_at),
      unconfirmed: r.stage !== "in_hand" && !r.sent_at && !!r.send_started_at,
    })),
  };
}

const HISTORY_PAGE = 1000;
const HISTORY_MAX_PAGES = 10;

/**
 * The account's rent ledger, newest first, read in pages: which leases ever
 * had a payment recorded here, and what was paid ahead. Null when a read
 * failed, and the caller then sends nothing.
 */
export async function loadRentHistory(client: SupabaseClient, orgId: string): Promise<LateRentHistoryRow[] | null> {
  const out: LateRentHistoryRow[] = [];
  for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
    const { data, error } = await client
      .from("rent_payments")
      .select("id,tenancy_id,period_month,amount_cents,paid_on,created_at")
      .eq("organization_id", orgId)
      .order("paid_on", { ascending: false })
      .order("id", { ascending: false })
      .range(page * HISTORY_PAGE, (page + 1) * HISTORY_PAGE - 1);
    if (error) return null;
    const rows = (data ?? []) as { tenancy_id: string; period_month: string | null; amount_cents: number; created_at?: string | null }[];
    for (const r of rows) out.push({ tenancyId: r.tenancy_id, periodMonth: r.period_month, amountCents: r.amount_cents, createdAt: r.created_at ?? null });
    if (rows.length < HISTORY_PAGE) break;
  }
  return out;
}

/** Returned payments over the carry-forward months. Null when the read failed, and the caller then sends nothing. */
export async function loadReturnHistory(client: SupabaseClient, orgId: string, month: string): Promise<LateRentReturnRow[] | null> {
  const { data, error } = await client
    .from("tenancy_nsf_charges")
    .select("tenancy_id,incurred_on")
    .eq("organization_id", orgId)
    .gte("incurred_on", shiftMonth(month, -(LATE_RENT_CARRY_MONTHS + 1)))
    .limit(5000);
  if (error) return null;
  return ((data ?? []) as { tenancy_id: string; incurred_on: string | null }[]).map((r) => ({ tenancyId: r.tenancy_id, incurredOn: r.incurred_on }));
}

/**
 * Has the account turned late rent emails on? OPT-IN: with no settings row the
 * answer is no (isDripEnqueueEnabled), and nothing is sent. This row is the
 * one switch: "Every message we send" and the Who paid card both write it.
 * Reads only.
 */
export async function lateRentMessageOn(client: SupabaseClient, orgId: string): Promise<boolean> {
  const event = getNotificationEvent(LATE_RENT_EVENT_KEY);
  if (!event || !event.active) return false;
  const { data, error } = await client
    .from("notification_settings")
    .select("event_key, enabled, subject_template, body_template, recipients, accent_color")
    .eq("organization_id", orgId)
    .eq("event_key", LATE_RENT_EVENT_KEY)
    .maybeSingle();
  if (error) return false;
  return isDripEnqueueEnabled((data as NotificationSettingRow | null) ?? null);
}

/** Can a late rent notice really go out for this account right now? Not for a quiet account, and only when the message is on. */
export async function lateRentCanSend(client: SupabaseClient, orgId: string): Promise<boolean> {
  if (isQuietNotificationOrg(orgId)) return false;
  return lateRentMessageOn(client, orgId);
}

/** Money into the bank that nobody has reviewed yet. Null when the read failed: the caller then sends nothing. */
export async function loadUnreviewedBankCredits(client: SupabaseClient, orgId: string, since: string): Promise<LateRentBankCredit[] | null> {
  const { data, error } = await client
    .from("bank_transactions")
    .select("amount_cents,posted_on")
    .eq("organization_id", orgId)
    .eq("direction", "credit")
    .eq("triage_status", "pending")
    .gte("posted_on", since)
    .limit(200);
  if (error) return null;
  return ((data ?? []) as { amount_cents: number; posted_on: string | null }[]).map((r) => ({ amountCents: r.amount_cents, postedOn: r.posted_on }));
}

/** Everything the Who paid page needs to show the monitoring state. Reads only. */
export async function loadLateRentView(
  client: SupabaseClient,
  orgId: string,
  picture: WhoPaid,
  today: string,
): Promise<{ ready: boolean; sending: boolean; settings: LateRentSettings; decisions: LateRentDecision[] }> {
  const lastMonth = shiftMonth(picture.month, -1);
  const [{ settings: stored, ready: settingsReady }, { marks, ready: marksReady }, credits, previous, history, messageOn, returnHistory] = await Promise.all([
    loadLateRentSettings(client, orgId),
    loadLateRentMarks(client, orgId, lastMonth),
    loadUnreviewedBankCredits(client, orgId, lastMonth),
    loadWhoPaid(client, orgId, lastMonth, today),
    loadRentHistory(client, orgId),
    lateRentMessageOn(client, orgId),
    loadReturnHistory(client, orgId, picture.month),
  ]);
  // On means the account turned the message on AND the account column is not
  // switched off. The page shows exactly what the sweep requires.
  const settings = { ...stored, enabled: stored.enabled && messageOn };
  const ready = settingsReady && marksReady;
  // The page promises a notice only when one can really go out: the table is
  // there, the sweep is registered, the message is on, the account is not quiet.
  const sending = ready && LATE_RENT_SWEEP_REGISTERED && settings.enabled && !isQuietNotificationOrg(orgId);
  // An unread bank feed or ledger could hide a payment, so it counts as a failed read.
  const prev = credits == null || history == null || returnHistory == null ? { ...previous, failed: true } : previous;
  return {
    ready,
    sending,
    settings,
    decisions: ready ? decideLateRent({ orgId, picture, previous: prev, today, settings, marks, bankCredits: credits ?? [], history, returnHistory: returnHistory ?? [], sending }) : [],
  };
}

export type LateRentSendResult = { delivered: boolean; attempted: number; skipped?: string | null };

export type LateRentOrg = {
  id: string;
  name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  reply_to_email: string | null;
  public_contact_email: string | null;
};

export type LateRentDeps = {
  now: () => number;
  /** The email to the landlord. Must report honestly whether anything was delivered. */
  send: (org: LateRentOrg, message: ReturnType<typeof lateRentMessage>) => Promise<LateRentSendResult>;
  /** The phone alert, after the email went. Never changes the result. */
  push: (org: LateRentOrg, message: ReturnType<typeof lateRentMessage>) => Promise<void>;
  /** Is the message switched on for this account, and may it be sent at all? */
  canSend: (org: LateRentOrg) => Promise<boolean>;
};

/** The account owners' addresses. Null when the member list could not be read: then nobody is written to. */
export async function ownerFallback(admin: SupabaseClient, org: LateRentOrg): Promise<string[] | null> {
  const { data, error } = await admin.from("memberships").select("user_id, role").eq("organization_id", org.id);
  if (error) return null;
  const members: NotifyMember[] = [];
  for (const m of (data ?? []) as { user_id: string; role: string }[]) {
    // Rent is the owner's business: account owners only, as with a failed debit.
    if (m.role !== "owner_admin") continue;
    const { data: u } = await getUserByIdCached(admin, m.user_id);
    members.push({ role: m.role, email: u?.user?.email ?? null });
  }
  return resolveLeadNotifyEmails(members, [org.reply_to_email, org.public_contact_email]).slice(0, MAX_RECIPIENTS);
}

/** The real sender: the notification helper for email. */
export function realLateRentDeps(admin: SupabaseClient): LateRentDeps {
  return {
    now: () => Date.now(),
    canSend: (org) => lateRentCanSend(admin, org.id),
    send: async (org, message) => {
      // The owners could not be read: do not fall back to any other address.
      // Reported as a failed send, so the claims go back and the run is not ok.
      const owners = await ownerFallback(admin, org);
      if (owners == null) return { delivered: false, attempted: 1, skipped: "owners_not_read" };
      const res = await sendOrgNotification({
        client: admin,
        org: { id: org.id, name: org.name, brand_color: org.brand_color, logo_url: org.logo_url, reply_to_email: org.reply_to_email },
        eventKey: LATE_RENT_EVENT_KEY,
        vars: { org_name: org.name ?? "" },
        operatorFallback: owners,
        action: { label: message.actionLabel, url: `${APP_URL}${message.path}` },
        renderedOverride: { subject: message.subject, body: message.body },
      });
      return { delivered: res.delivered, attempted: res.attempted, skipped: res.skipped ?? null };
    },
    // The phone alert is not wired yet: a new alert sender needs its row in
    // lib/message-catalog.ts first (scripts/test-s824e-message-catalog.ts).
    // The exact lines are in claude-scratch/s882/d/REPORT.md, "Lead must wire".
    push: async () => undefined,
  };
}

export type LateRentOrgResult = {
  org: string;
  why: string;
  sent: number; // leases named in a delivered message
  claimed: number;
  released: number;
  errors: number;
  /** Notices whose send began and was never confirmed. Not sent again by themselves. */
  needsLook: number;
};

/**
 * Claim one notice. True when this run now holds it. A row that is already
 * there belongs to another run or was sent, unless its claim went stale with
 * no send behind it, which this run may take over.
 */
async function claim(admin: SupabaseClient, orgId: string, x: LateRentDecision, token: string, nowMs: number): Promise<"claimed" | "taken" | "error"> {
  const nowIso = new Date(nowMs).toISOString();
  const ins = await admin
    .from("late_rent_notices")
    .insert({ organization_id: orgId, tenancy_id: x.tenancyId, period_month: x.month, stage: x.stage, claim_token: token, claimed_at: nowIso })
    .select("tenancy_id");
  if (!ins.error) return (ins.data ?? []).length > 0 ? "claimed" : "taken";
  if (ins.error.code !== "23505") return "error";
  const staleBefore = new Date(nowMs - LATE_RENT_STALE_CLAIM_MINUTES * 60_000).toISOString();
  const take = await admin
    .from("late_rent_notices")
    .update({ claim_token: token, claimed_at: nowIso })
    .eq("organization_id", orgId)
    .eq("tenancy_id", x.tenancyId)
    .eq("period_month", x.month)
    .eq("stage", x.stage)
    .is("sent_at", null)
    // A claim whose send already began is never taken over: the message may have gone.
    .is("send_started_at", null)
    .lt("claimed_at", staleBefore)
    .select("tenancy_id");
  if (take.error) return "error";
  return (take.data ?? []).length > 0 ? "claimed" : "taken";
}

/** Late rent for one account: decide, claim, send one message, stamp or give back. */
export async function runLateRentForOrg(admin: SupabaseClient, org: LateRentOrg, settings: LateRentSettings, deps: LateRentDeps): Promise<LateRentOrgResult> {
  const out: LateRentOrgResult = { org: org.id, why: "", sent: 0, claimed: 0, released: 0, errors: 0, needsLook: 0 };
  const nowMs = deps.now();
  const { today, hour } = torontoNow(nowMs);
  const month = `${today.slice(0, 7)}-01`;
  const lastMonth = shiftMonth(month, -1);
  // Cheap exits before any read of the ledger.
  if (!settings.enabled) return { ...out, why: "off" };
  // A quiet account (lib/quiet-orgs) is skipped before anything is read or claimed.
  if (isQuietNotificationOrg(org.id)) return { ...out, why: "quiet_account" };
  // A month that began before monitoring did is never judged.
  if (month < LATE_RENT_MONITORING_SINCE) return { ...out, why: "before_monitoring" };
  // Opt-in: the account must have turned the message on. Read before any
  // ledger read and before any claim, so an account with it off is never
  // marked as told.
  if (!(await deps.canSend(org))) return { ...out, why: "message_off" };
  if (!inLateRentSendWindow(hour)) return { ...out, why: "quiet_hours" };
  if (Number(today.slice(8, 10)) < Math.max(LATE_RENT_FIRST_DAY_MIN, settings.firstDay)) return { ...out, why: "before_first_day" };

  const { marks, ready, needsLook } = await loadLateRentMarks(admin, org.id, lastMonth, nowMs);
  if (!ready) return { ...out, why: "marks_not_read", errors: 1 };
  out.needsLook = needsLook;
  if (marks.some((m) => m.stage !== "in_hand" && m.sentOn === today)) return { ...out, why: "already_sent_today" };

  const [picture, previous, bankCredits, history, returnHistory] = await Promise.all([
    loadWhoPaid(admin, org.id, month, today),
    loadWhoPaid(admin, org.id, lastMonth, today),
    loadUnreviewedBankCredits(admin, org.id, lastMonth),
    loadRentHistory(admin, org.id),
    loadReturnHistory(admin, org.id, month),
  ]);
  // Any read that failed: send nothing for this account, and say so in the summary.
  if (picture.failed || previous.failed || bankCredits == null || history == null || returnHistory == null) return { ...out, why: "records_not_read", errors: 1 };
  const decisions = decideLateRent({ orgId: org.id, picture, previous, today, settings, marks, bankCredits, history, returnHistory });
  const plan = planLateRentRun({ decisions, marks, settings, today, hour });
  if (plan.why !== "send") return { ...out, why: plan.why };
  // Claim in a fixed order. The first claim is the lock for this account: a
  // run that cannot take it stops, so two runs at once never send two messages.
  const token = randomUUID();
  const mine: LateRentDecision[] = [];
  for (const [i, x] of plan.send.entries()) {
    const got = await claim(admin, org.id, x, token, nowMs);
    if (got === "claimed") mine.push(x);
    if (got === "error") out.errors++;
    if (i === 0 && got !== "claimed") return { ...out, why: got === "error" ? "claim_failed" : "another_run_has_it" };
  }
  out.claimed = mine.length;

  const message = lateRentMessage({ month, items: mine });
  // Mark that the send is starting. From here the claims are never taken over
  // or sent again by themselves: if this run dies now, a person looks.
  const started = await admin
    .from("late_rent_notices")
    .update({ send_started_at: new Date(deps.now()).toISOString() })
    .eq("organization_id", org.id)
    .eq("claim_token", token)
    .is("sent_at", null)
    .select("tenancy_id");
  if (started.error || (started.data ?? []).length !== mine.length) {
    const undo = await admin.from("late_rent_notices").delete().eq("organization_id", org.id).eq("claim_token", token).is("sent_at", null).select("tenancy_id");
    if (undo.error) console.error("[late-rent] claim not given back:", org.id, undo.error.message);
    else out.released = (undo.data ?? []).length;
    return { ...out, why: "claim_failed", errors: out.errors + 1 };
  }
  let result: LateRentSendResult;
  try {
    result = await deps.send(org, message);
  } catch {
    result = { delivered: false, attempted: 0, skipped: "threw" };
  }

  if (result.delivered) {
    const stamp = await admin
      .from("late_rent_notices")
      .update({ sent_at: new Date(deps.now()).toISOString() })
      .eq("organization_id", org.id)
      .eq("claim_token", token)
      .is("sent_at", null)
      .select("tenancy_id");
    if (stamp.error || (stamp.data ?? []).length !== mine.length) {
      // The message went but the stamp did not. Say so. The send-started mark
      // stays, so it is never sent again by itself.
      console.error("[late-rent] sent but not stamped:", org.id, stamp.error?.message ?? "row count");
      out.errors++;
    }
    out.sent = mine.length;
    out.why = "sent";
    await deps.push(org, message).catch(() => undefined);
    return out;
  }

  // Nobody was told. Give every claim back so nothing reads as told.
  const back = await admin
    .from("late_rent_notices")
    .delete()
    .eq("organization_id", org.id)
    .eq("claim_token", token)
    .is("sent_at", null)
    .select("tenancy_id");
  if (back.error) {
    console.error("[late-rent] claim not given back:", org.id, back.error.message);
    out.errors++;
  } else {
    out.released = (back.data ?? []).length;
  }
  // A send that was tried and failed is an error. A switch that is off is not.
  if (shouldRetrySend(result)) out.errors++;
  out.why = shouldRetrySend(result) ? "send_failed" : `not_sent_${result.skipped ?? "unknown"}`;
  return out;
}

export type LateRentSummary = {
  ok: boolean;
  reason?: string;
  accounts: number;
  sent: number;
  leases: number;
  released: number;
  errors: number;
  /** Notices whose send began and was never confirmed, across accounts. */
  needsLook: number;
  /** True when the run stopped starting new accounts to stay inside its time. */
  stoppedEarly: boolean;
  /** Accounts this run did not get to. The start rotates by the hour, so they come first later. */
  notReached: number;
  details: LateRentOrgResult[];
};

/** No new account is started after this long, so the route always answers in time. */
export const LATE_RENT_BUDGET_MS = 40_000;
const ORG_PAGE = 1000;

/** Every account with a lease. Never throws. */
export async function runLateRentSweep(admin: SupabaseClient, deps: LateRentDeps = realLateRentDeps(admin), onlyOrg?: string | null): Promise<LateRentSummary> {
  const out: LateRentSummary = { ok: true, accounts: 0, sent: 0, leases: 0, released: 0, errors: 0, needsLook: 0, stoppedEarly: false, notReached: 0, details: [] };
  const startedAt = deps.now();
  const { hour } = torontoNow(startedAt);
  if (!inLateRentSendWindow(hour)) return { ...out, reason: "quiet_hours" };

  // Without the table from migration 0378 nothing can be claimed, so nothing is sent.
  const probe = await admin.from("late_rent_notices").select("tenancy_id").limit(1);
  if (probe.error) return { ...out, ok: false, reason: "migration_0378_not_applied", errors: 1 };

  // Every account with a lease, read in pages.
  const seen = new Set<string>();
  for (let page = 0; ; page++) {
    let leaseQuery = admin.from("tenancies").select("id,organization_id").in("status", ["active", "upcoming", "ended"]);
    if (onlyOrg) leaseQuery = leaseQuery.eq("organization_id", onlyOrg);
    const leases = await leaseQuery.order("id", { ascending: true }).range(page * ORG_PAGE, (page + 1) * ORG_PAGE - 1);
    if (leases.error) return { ...out, ok: false, reason: `lease_query_error:${leases.error.message}`, errors: 1 };
    const rows = (leases.data ?? []) as { organization_id: string }[];
    for (const r of rows) seen.add(r.organization_id);
    if (rows.length < ORG_PAGE) break;
  }
  const orgIds = [...seen];
  if (orgIds.length === 0) return { ...out, reason: "nothing_due" };

  const orgs = await admin
    .from("organizations")
    .select("id,name,brand_color,logo_url,reply_to_email,public_contact_email,closed_at,late_rent_enabled,late_rent_first_day,late_rent_second_after_days")
    .in("id", orgIds);
  if (orgs.error) return { ...out, ok: false, reason: `org_query_error:${orgs.error.message}`, errors: 1 };

  type OrgRow = LateRentOrg & { closed_at: string | null; late_rent_enabled?: unknown; late_rent_first_day?: unknown; late_rent_second_after_days?: unknown };
  // A fixed order, started at a different account each hour, so a run that
  // runs out of time does not always leave the same accounts out.
  const open = ((orgs.data ?? []) as OrgRow[]).filter((r) => !r.closed_at).sort((a, b) => a.id.localeCompare(b.id));
  const from = open.length > 0 ? Math.floor(startedAt / 3_600_000) % open.length : 0;
  const ordered = [...open.slice(from), ...open.slice(0, from)];
  for (const [i, row] of ordered.entries()) {
    if (deps.now() - startedAt > LATE_RENT_BUDGET_MS) {
      out.stoppedEarly = true;
      out.notReached = ordered.length - i;
      break;
    }
    out.accounts++;
    try {
      const r = await runLateRentForOrg(admin, row, cleanLateRentSettings(row), deps);
      if (r.why === "sent") out.sent++;
      out.leases += r.sent;
      out.released += r.released;
      out.errors += r.errors;
      out.needsLook += r.needsLook;
      if (r.claimed > 0 || r.errors > 0 || r.needsLook > 0) out.details.push(r);
    } catch (e) {
      out.errors++;
      out.details.push({ org: row.id, why: `threw:${e instanceof Error ? e.message : "error"}`, sent: 0, claimed: 0, released: 0, errors: 1, needsLook: 0 });
    }
  }
  if (out.errors > 0 || out.needsLook > 0 || out.stoppedEarly) out.ok = false;
  if (out.stoppedEarly) out.reason = "out_of_time";
  return out;
}
