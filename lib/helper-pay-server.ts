// S869g: approval-gated Pay for the helper. The database and sending half.
// Every rule is in lib/helper-pay.ts (pure, tested); this file reads, runs
// the rule, and writes. All writes use the service role: the tables grant
// members read only (migration 0365).
//
// Reused as is: lib/spend-cap.ts (the per-ad and monthly limits),
// distribution_channel_accounts (where the limits live),
// distribution_channel_spend (the charge ledger), sendNotificationEmail,
// push alerts (lib/push-server.ts) and sendSms (lib/sms.ts).
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "./supabase/admin";
import { roleCan } from "./roles";
import { periodSpendCheck, sumPeriodSpendCents } from "./spend-cap";
import { sendNotificationEmail } from "./email";
import { getUserByIdCached } from "./auth-email-cache";
import { pushToOrg, pushToUser } from "./push-server";
import { pushPayload } from "./push";
import { sendSms, smsLive, isWithinQuietHours } from "./sms";
import { canUseRenterSms } from "./billing";
import { isQuietNotificationOrg } from "./quiet-orgs";
import {
  canApprovePay,
  canChangePaySettings,
  cleanPayOutcome,
  cleanPayReport,
  committedPayCents,
  eligibleApprovers,
  helperPayState,
  mayIssuePayToken,
  payApprovalEmail,
  payApprovalPush,
  payApprovalSms,
  payCapCheck,
  payDecideCheck,
  payNotifyPlan,
  payOutcomeLanding,
  payRedeemCheck,
  payRefusalLine,
  payRequestDecision,
  paySettingsFromRow,
  payWhere,
  isPaySite,
  type HelperPayState,
  type PayRefusal,
  type PayRequestRow,
  type PaySettings,
  type PayStatus,
} from "./helper-pay";

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com").replace(/\/$/, "");

const ROW_COLUMNS =
  "id, organization_id, property_id, channel, amount_cents, currency, items, page_url, status, requested_by, requested_at, decided_by, decided_at, expires_at, token_hash, token_issued_at, redeemed_at, redeemed_by, paid_at, outcome_note, external_url, spend_id";

type DbRow = {
  id: string;
  organization_id: string;
  property_id: string;
  channel: string;
  amount_cents: number;
  currency: string;
  items: unknown;
  page_url: string | null;
  status: PayStatus;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  expires_at: string | null;
  token_hash: string | null;
  token_issued_at: string | null;
  redeemed_at: string | null;
  redeemed_by: string | null;
  paid_at: string | null;
  outcome_note: string | null;
  external_url: string | null;
  spend_id: string | null;
};

function toRow(r: DbRow): PayRequestRow {
  return {
    id: r.id,
    organizationId: r.organization_id,
    propertyId: r.property_id,
    channel: r.channel,
    amountCents: r.amount_cents,
    currency: r.currency,
    status: r.status,
    requestedBy: r.requested_by,
    requestedAt: r.requested_at,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    expiresAt: r.expires_at,
    tokenHash: r.token_hash,
    redeemedAt: r.redeemed_at,
  };
}

export function hashPayToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function newPayToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function loadPaySettings(admin: SupabaseClient, organizationId: string): Promise<PaySettings> {
  const { data } = await admin
    .from("helper_pay_settings")
    .select("enabled, approver_user_ids, notify_email, notify_push, notify_sms, sms_quiet_hours")
    .eq("organization_id", organizationId)
    .maybeSingle();
  return paySettingsFromRow(data as Record<string, unknown> | null);
}

/** The person's seat in this account, read with the service role. Null when not a member. */
async function memberCaps(admin: SupabaseClient, organizationId: string, userId: string) {
  const { data } = await admin.from("memberships").select("role").eq("organization_id", organizationId).eq("user_id", userId).limit(1);
  const role = (data?.[0] as { role?: string } | undefined)?.role;
  if (role == null) return null;
  return {
    manageBilling: roleCan(role, "manage_billing"),
    manageSettings: roleCan(role, "manage_settings"),
    manageProperties: roleCan(role, "manage_properties"),
  };
}

/** The existing limits for this site, with other approvals' money counted in. */
async function loadCap(
  admin: SupabaseClient,
  input: { organizationId: string; channel: string; amountCents: number; excludeRequestId?: string | null; now: number },
): Promise<{ ok: true } | { ok: false; reason: PayRefusal }> {
  const { data: acct } = await admin
    .from("distribution_channel_accounts")
    .select("spend_max_cents, spend_period_max_cents, spend_revoked_at")
    .eq("organization_id", input.organizationId)
    .eq("channel", input.channel)
    .maybeSingle();
  const a = acct as { spend_max_cents: number | null; spend_period_max_cents: number | null; spend_revoked_at: string | null } | null;
  const [spent, { data: others }] = await Promise.all([
    sumPeriodSpendCents(admin, { organizationId: input.organizationId, channel: input.channel, now: new Date(input.now) }),
    admin
      .from("helper_pay_requests")
      .select(ROW_COLUMNS)
      .eq("organization_id", input.organizationId)
      .eq("channel", input.channel)
      .in("status", ["approved", "redeemed"]),
  ]);
  const promised = committedPayCents(((others ?? []) as DbRow[]).map(toRow), input.now, input.excludeRequestId);
  const cap = periodSpendCheck({
    spentThisPeriodCents: spent + promised,
    nextChargeCents: input.amountCents,
    periodMaxCents: a?.spend_period_max_cents ?? null,
    perAdMaxCents: a?.spend_max_cents ?? null,
  });
  return payCapCheck({ perAdMaxCents: a?.spend_max_cents ?? null, revoked: !!a?.spend_revoked_at, cap });
}

export type HelperPayAnswer = {
  ok: true;
  state: HelperPayState;
  requestId?: string;
  site?: string;
  rentalId?: string;
  amountCents?: number;
  currency?: string;
  /** Milliseconds, so the helper compares with its own clock. */
  expiresAt?: number;
  /** The one-time pass. Only with state "approved", only to the person who asked. */
  token?: string;
  reason?: string;
  line?: string;
};

function refused(reason: PayRefusal): HelperPayAnswer {
  return { ok: true, state: reason === "setting_off" ? "off" : "refused", reason, line: payRefusalLine(reason) };
}

async function answerFor(admin: SupabaseClient, settings: PaySettings, db: DbRow, userId: string, now: number): Promise<HelperPayAnswer> {
  const row = toRow(db);
  const state = helperPayState(settings, row, now);
  const out: HelperPayAnswer = {
    ok: true,
    state,
    requestId: db.id,
    site: db.channel,
    rentalId: db.property_id,
    amountCents: db.amount_cents,
    currency: db.currency,
  };
  if (state !== "approved" || !mayIssuePayToken({ row, userId, settings, now })) return out;
  // A fresh pass each time the asker's helper asks; the one before stops working.
  // Only one hash is ever stored, and redeem_helper_pay_token takes it once.
  const token = newPayToken();
  const { data: upd } = await admin
    .from("helper_pay_requests")
    .update({ token_hash: hashPayToken(token), token_issued_at: new Date(now).toISOString() })
    .eq("id", db.id)
    .eq("status", "approved")
    .is("redeemed_at", null)
    .select("id");
  if (!upd || upd.length === 0) return { ...out, state: "used" };
  return { ...out, token, expiresAt: db.expires_at ? Date.parse(db.expires_at) : undefined };
}

/** The helper reached a Pay step. Opens (or finds) the request and alerts the approvers once. */
export async function helperPayRequest(input: { userId: string; report: unknown }): Promise<HelperPayAnswer | { ok: false; error: string }> {
  const admin = createAdminClient();
  if (!admin) return { ok: false, error: "not_configured" };
  const now = Date.now();
  const report = cleanPayReport(input.report);
  if (!report) return refused("bad_report");
  const { data: prop } = await admin.from("properties").select("id, organization_id, address").eq("id", report.rentalId).maybeSingle();
  const p = prop as { id: string; organization_id: string; address: string | null } | null;
  if (!p) return refused("wrong_rental");
  const caps = await memberCaps(admin, p.organization_id, input.userId);
  if (!caps || !caps.manageProperties) return refused("not_allowed");
  const settings = await loadPaySettings(admin, p.organization_id);
  if (!settings.enabled) return refused("setting_off");

  const { data: openRows } = await admin
    .from("helper_pay_requests")
    .select(ROW_COLUMNS)
    .eq("organization_id", p.organization_id)
    .eq("property_id", p.id)
    .eq("channel", report.site)
    .in("status", ["pending", "approved"])
    .order("requested_at", { ascending: false })
    .limit(1);
  const open = ((openRows ?? []) as DbRow[])[0] ?? null;
  const cap = await loadCap(admin, { organizationId: p.organization_id, channel: report.site, amountCents: report.amountCents, excludeRequestId: open?.id, now });
  const decision = payRequestDecision({ settings, report, cap, open: open ? toRow(open) : null, now });
  if (decision.action === "refuse") return refused(decision.reason);
  if (decision.action === "reuse" && open) return answerFor(admin, settings, open, input.userId, now);
  if (decision.action === "replace") {
    await admin.from("helper_pay_requests").update({ status: "cancelled", outcome_note: "Replaced: the amount changed or it ran out." }).eq("id", decision.cancelId).in("status", ["pending", "approved"]);
  }
  const { data: made, error } = await admin
    .from("helper_pay_requests")
    .insert({
      organization_id: p.organization_id,
      property_id: p.id,
      channel: report.site,
      amount_cents: report.amountCents,
      currency: report.currency,
      items: report.itemsOnPage,
      page_url: report.pageUrl,
      requested_by: input.userId,
    })
    .select(ROW_COLUMNS)
    .maybeSingle();
  if (error || !made) {
    // Another tab asked in the same moment (the one-open index): hand back that one.
    const { data: again } = await admin
      .from("helper_pay_requests")
      .select(ROW_COLUMNS)
      .eq("organization_id", p.organization_id)
      .eq("property_id", p.id)
      .eq("channel", report.site)
      .in("status", ["pending", "approved"])
      .limit(1);
    const other = ((again ?? []) as DbRow[])[0];
    return other ? answerFor(admin, settings, other, input.userId, now) : { ok: false, error: "save_failed" };
  }
  const row = made as DbRow;
  await notifyApprovers(admin, { row, settings, address: p.address, askedByUserId: input.userId }).catch(() => {});
  return answerFor(admin, settings, row, input.userId, now);
}

/** Email, phone alert and text to the approvers, each stamped so it goes once. */
async function notifyApprovers(admin: SupabaseClient, input: { row: DbRow; settings: PaySettings; address: string | null; askedByUserId: string }) {
  const { row, settings } = input;
  if (isQuietNotificationOrg(row.organization_id)) return;
  const { data: orgRow } = await admin
    .from("organizations")
    .select("name, brand_color, logo_url, reply_to_email, closed_at, plan, sms_enabled, alert_mobile_e164, booking_timezone")
    .eq("id", row.organization_id)
    .maybeSingle();
  const org = orgRow as {
    name: string | null;
    brand_color: string | null;
    logo_url: string | null;
    reply_to_email: string | null;
    closed_at: string | null;
    plan: string | null;
    sms_enabled: boolean | null;
    alert_mobile_e164: string | null;
    booking_timezone: string | null;
  } | null;
  if (!org || org.closed_at) return;

  const { data: members } = await admin.from("memberships").select("user_id, role").eq("organization_id", row.organization_id);
  const list = (members ?? []) as { user_id: string; role: string }[];
  const approvers = list.filter((m) =>
    canApprovePay({ userId: m.user_id, caps: { manageBilling: roleCan(m.role, "manage_billing"), manageSettings: roleCan(m.role, "manage_settings") }, settings }),
  );
  const owners = approvers.filter((m) => roleCan(m.role, "manage_billing"));
  const picked = approvers.filter((m) => !roleCan(m.role, "manage_billing"));

  const where = payWhere(input.address);
  const url = `${APP_URL}/dashboard/pay-approvals/${row.id}`;
  const askedBy = (await getUserByIdCached(admin, input.askedByUserId)).data.user?.email ?? null;
  const items = Array.isArray(row.items) ? (row.items as { label: string; cents: number }[]) : [];
  const plan = payNotifyPlan({
    settings,
    smsLive: smsLive() && org.sms_enabled === true && canUseRenterSms(org.plan),
    quietHours: isWithinQuietHours(new Date(), org.booking_timezone || "America/Toronto"),
    mobile: org.alert_mobile_e164,
  });
  const stamp: Record<string, string> = {};
  const nowISO = new Date().toISOString();

  if (plan.email) {
    const mail = payApprovalEmail({ amountCents: row.amount_cents, site: row.channel, where, askedBy, items });
    let sent = 0;
    for (const m of approvers) {
      const to = (await getUserByIdCached(admin, m.user_id)).data.user?.email;
      if (!to) continue;
      const res = await sendNotificationEmail({
        to_email: to,
        subject: mail.subject,
        body: mail.body,
        action_label: mail.actionLabel,
        action_url: url,
        org_name: org.name,
        brand_color: org.brand_color,
        logo_url: org.logo_url,
        reply_to_email: org.reply_to_email,
      });
      if (res.sent) sent++;
    }
    if (sent > 0) stamp.notified_email_at = nowISO;
  }
  if (plan.push) {
    const p = payApprovalPush({ amountCents: row.amount_cents, site: row.channel, where });
    const payload = pushPayload({ kind: "pay_approval", title: p.title, body: p.body, url });
    let sent = 0;
    if (owners.length > 0) sent += (await pushToOrg(row.organization_id, "pay_approval", payload, { roles: ["owner_admin"], admin })).sent;
    for (const m of picked) sent += (await pushToUser(m.user_id, payload)).sent;
    if (sent > 0) stamp.notified_push_at = nowISO;
  }
  if (plan.sms) {
    const res = await sendSms({
      to: org.alert_mobile_e164,
      body: payApprovalSms({ amountCents: row.amount_cents, site: row.channel, where, url }),
      organizationId: row.organization_id,
    });
    if (res.sent) stamp.notified_sms_at = nowISO;
  }
  if (Object.keys(stamp).length > 0) await admin.from("helper_pay_requests").update(stamp).eq("id", row.id);
}

/** Approve or decline, from the approver's page. */
export async function decidePayRequest(input: { userId: string; requestId: string; approve: boolean }): Promise<{ ok: true } | { ok: false; reason: PayRefusal }> {
  const admin = createAdminClient();
  if (!admin) return { ok: false, reason: "not_allowed" };
  const now = Date.now();
  const { data } = await admin.from("helper_pay_requests").select(ROW_COLUMNS).eq("id", input.requestId).maybeSingle();
  const db = data as DbRow | null;
  if (!db) return { ok: false, reason: "not_pending" };
  const caps = await memberCaps(admin, db.organization_id, input.userId);
  const settings = await loadPaySettings(admin, db.organization_id);
  const mayApprove = !!caps && canApprovePay({ userId: input.userId, caps, settings });
  const cap = input.approve
    ? await loadCap(admin, { organizationId: db.organization_id, channel: db.channel, amountCents: db.amount_cents, excludeRequestId: db.id, now })
    : ({ ok: true } as const);
  const check = payDecideCheck({ row: toRow(db), mayApprove, approve: input.approve, settings, cap, now });
  if (!check.ok) return check;
  const { data: upd } = await admin
    .from("helper_pay_requests")
    .update({
      status: input.approve ? "approved" : "declined",
      decided_by: input.userId,
      decided_at: new Date(now).toISOString(),
      expires_at: check.expiresAt,
    })
    .eq("id", db.id)
    .eq("status", "pending")
    .select("id");
  // Two approvers pressed at once: the first answer stands.
  if (!upd || upd.length === 0) return { ok: false, reason: "not_pending" };
  return { ok: true };
}

/** The helper is about to press Pay. Marks the pass used, once, or says why not. */
export async function helperPayRedeem(input: {
  userId: string;
  requestId: string;
  token: string;
  site: string;
  rentalId: string;
  amountCents: number;
}): Promise<{ ok: true; redeemed: boolean; reason?: string; line?: string } | { ok: false; error: string }> {
  const admin = createAdminClient();
  if (!admin) return { ok: false, error: "not_configured" };
  const now = Date.now();
  const no = (reason: PayRefusal) => ({ ok: true as const, redeemed: false, reason, line: payRefusalLine(reason) });
  if (!isPaySite(input.site) || !/^[A-Za-z0-9_-]{32,128}$/.test(input.token) || !Number.isInteger(input.amountCents)) return no("token_wrong");
  const { data } = await admin.from("helper_pay_requests").select(ROW_COLUMNS).eq("id", input.requestId).maybeSingle();
  const db = data as DbRow | null;
  if (!db) return no("token_wrong");
  const caps = await memberCaps(admin, db.organization_id, input.userId);
  if (!caps || !caps.manageProperties) return no("not_allowed");
  const settings = await loadPaySettings(admin, db.organization_id);
  const cap = await loadCap(admin, { organizationId: db.organization_id, channel: db.channel, amountCents: db.amount_cents, excludeRequestId: db.id, now });
  const tokenHash = hashPayToken(input.token);
  const check = payRedeemCheck({
    settings,
    row: toRow(db),
    organizationId: db.organization_id,
    rentalId: input.rentalId,
    site: input.site,
    amountCents: input.amountCents,
    tokenHash,
    userId: input.userId,
    cap,
    now,
  });
  if (!check.ok) return no(check.reason);
  // One statement in the database decides; a second call with the same pass gets false.
  const { data: won, error } = await admin.rpc("redeem_helper_pay_token", {
    p_request_id: db.id,
    p_organization_id: db.organization_id,
    p_property_id: input.rentalId,
    p_channel: input.site,
    p_amount_cents: input.amountCents,
    p_token_hash: tokenHash,
    p_user_id: input.userId,
  });
  if (error || won !== true) return no("used");
  return { ok: true, redeemed: true };
}

/** What happened after Pay. "paid" and "unknown" write the charge to the ledger. */
export async function helperPayReport(input: { userId: string; requestId: string; outcome: unknown }): Promise<{ ok: boolean }> {
  const admin = createAdminClient();
  const outcome = cleanPayOutcome(input.outcome);
  if (!admin || !outcome) return { ok: false };
  const { data } = await admin.from("helper_pay_requests").select(ROW_COLUMNS).eq("id", input.requestId).maybeSingle();
  const db = data as DbRow | null;
  // Only the person whose helper used the pass may say how it ended, and only once.
  if (!db || db.status !== "redeemed" || db.redeemed_by !== input.userId) return { ok: false };
  const landing = payOutcomeLanding(outcome);
  const nowISO = new Date().toISOString();
  const { data: upd } = await admin
    .from("helper_pay_requests")
    .update({ status: landing.status, outcome_note: landing.note, paid_at: landing.status === "paid" ? nowISO : null })
    .eq("id", db.id)
    .eq("status", "redeemed")
    .select("id");
  if (!upd || upd.length === 0) return { ok: false };
  if (landing.writeLedger) {
    const { data: spend } = await admin
      .from("distribution_channel_spend")
      .insert({ organization_id: db.organization_id, channel: db.channel, amount_cents: db.amount_cents, currency: db.currency, charged_at: nowISO })
      .select("id")
      .maybeSingle();
    const spendId = (spend as { id: string } | null)?.id;
    if (spendId) await admin.from("helper_pay_requests").update({ spend_id: spendId }).eq("id", db.id);
  }
  return { ok: true };
}

/**
 * A pass that was used but never reported (the tab closed after Pay). Counted
 * as paid so the month's total errs high. Call from the 15-minute sweep.
 */
export async function closeUnreportedPayRequests(admin: SupabaseClient, graceMs: number, now = Date.now()): Promise<number> {
  const { data } = await admin
    .from("helper_pay_requests")
    .select("id, redeemed_by")
    .eq("status", "redeemed")
    .lt("redeemed_at", new Date(now - graceMs).toISOString())
    .limit(50);
  let n = 0;
  for (const r of (data ?? []) as { id: string; redeemed_by: string | null }[]) {
    if (!r.redeemed_by) continue;
    if ((await helperPayReport({ userId: r.redeemed_by, requestId: r.id, outcome: "unknown" })).ok) n++;
  }
  return n;
}

/** The ad's link, once the helper notes the new ad (the Kijiji capture saver calls this). */
export async function attachAdLinkToPayRequest(admin: SupabaseClient, input: { organizationId: string; propertyId: string; channel: string; url: string }): Promise<void> {
  const { data } = await admin
    .from("helper_pay_requests")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("property_id", input.propertyId)
    .eq("channel", input.channel)
    .eq("status", "paid")
    .is("external_url", null)
    .order("paid_at", { ascending: false })
    .limit(1);
  const id = ((data ?? []) as { id: string }[])[0]?.id;
  if (id) await admin.from("helper_pay_requests").update({ external_url: input.url }).eq("id", id);
}

/** The owner's switch, approvers and alert channels. */
export async function savePaySettings(input: {
  userId: string;
  organizationId: string;
  enabled: boolean;
  approverUserIds: string[];
  notifyEmail: boolean;
  notifyPush: boolean;
  notifySms: boolean;
  smsQuietHours: boolean;
}): Promise<{ ok: boolean; reason?: "not_allowed" | "save_failed" }> {
  const admin = createAdminClient();
  if (!admin) return { ok: false, reason: "save_failed" };
  const caps = await memberCaps(admin, input.organizationId, input.userId);
  if (!caps || !canChangePaySettings(caps)) return { ok: false, reason: "not_allowed" };
  // Keep only teammates who are in this account and whose seat can change settings.
  const { data: members } = await admin.from("memberships").select("user_id, role").eq("organization_id", input.organizationId);
  const allowed = new Set(
    ((members ?? []) as { user_id: string; role: string }[])
      .filter((m) => !roleCan(m.role, "manage_billing") && roleCan(m.role, "manage_settings"))
      .map((m) => m.user_id),
  );
  const { error } = await admin.from("helper_pay_settings").upsert(
    {
      organization_id: input.organizationId,
      enabled: input.enabled,
      approver_user_ids: [...new Set(input.approverUserIds)].filter((id) => allowed.has(id)),
      notify_email: input.notifyEmail,
      notify_push: input.notifyPush,
      notify_sms: input.notifySms,
      sms_quiet_hours: input.smsQuietHours,
      updated_by: input.userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id" },
  );
  if (error) return { ok: false, reason: "save_failed" };
  // Turning it off voids every open request and unused pass at once.
  if (!input.enabled) {
    await admin
      .from("helper_pay_requests")
      .update({ status: "cancelled", outcome_note: "Helper Pay was turned off." })
      .eq("organization_id", input.organizationId)
      .in("status", ["pending", "approved"]);
  }
  return { ok: true };
}

/** Teammates the owner may pick as approvers, with their email, for the Settings card. */
export async function loadPayApproverChoices(admin: SupabaseClient, organizationId: string): Promise<{ userId: string; email: string }[]> {
  const { data } = await admin.from("memberships").select("user_id, role").eq("organization_id", organizationId);
  const picks = eligibleApprovers(
    ((data ?? []) as { user_id: string; role: string }[]).map((m) => ({
      userId: m.user_id,
      manageBilling: roleCan(m.role, "manage_billing"),
      manageSettings: roleCan(m.role, "manage_settings"),
    })),
  );
  const out: { userId: string; email: string }[] = [];
  for (const m of picks) {
    const email = (await getUserByIdCached(admin, m.userId)).data.user?.email;
    if (email) out.push({ userId: m.userId, email });
  }
  return out.sort((a, b) => a.email.localeCompare(b.email));
}
