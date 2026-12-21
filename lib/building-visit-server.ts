// ============================================================================
// Building visits (S864): send each unit its notice (or update), log it, and
// send the trade one consolidated email. Rules live in lib/entry-notice.ts.
// Callers: Repairs actions (signed-in client, RLS-scoped).
// ============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendTenantMessageEmail } from "@/lib/email";
import { zonedWallTimeToUtc } from "@/lib/booking";
import { splitAddressUnit } from "@/lib/address-unit";
import { loadBuildingNotes } from "@/lib/building-book-server";
import { primaryTenant } from "@/lib/visit-units";
import type { VisitUnitRow } from "@/lib/visit-units-server";
import {
  noticeCheck,
  noticeText,
  tradeVisitText,
  entryBasis,
  noticedUnitIds,
  type NoticeLogRow,
  unitAccess,
  unitFit,
  visitPositions,
  headsUpEmailText,
  type NoticeCheck,
} from "@/lib/entry-notice";
import { formatClock } from "@/lib/repair-scheduling";
import { extraJobsForUnit, unitVisitTitle, tradeExtraLines, type FoldedJob, type FoldStatus } from "@/lib/visit-fold";
import { tradeJobUrl } from "@/lib/work-order-dispatch";
import { sendSms, smsLive, normalizePhoneE164, visitHeadsUpSms } from "@/lib/sms";
import { canUseRepairSms } from "@/lib/billing";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com";

export type VisitOrg = {
  id: string;
  name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  reply_to_email: string | null;
  booking_timezone?: string | null;
  public_contact_phone?: string | null;
  showing_arrival_phone?: string | null;
};

export type VisitWindow = { date: string; start: number; end: number };

export function windowStartMs(w: VisitWindow, tz: string | null | undefined): number {
  const [y, m, d] = w.date.split("-").map((n) => parseInt(n, 10));
  return zonedWallTimeToUtc(y, m, d, w.start, tz || "America/Toronto").getTime();
}

export function checkNotice(w: VisitWindow, tz: string | null | undefined, nowMs = Date.now()): NoticeCheck {
  return noticeCheck({ windowStartMs: windowStartMs(w, tz), startMinute: w.start, endMinute: w.end, nowMs });
}

function emailsOf(u: VisitUnitRow): { name: string | null; email: string }[] {
  return u.tenants
    .filter((t) => /@/.test((t.email ?? "").trim()))
    .map((t) => ({ name: t.name, email: (t.email as string).trim() }));
}

/** The job's trade and whether the landlord authorized it to enter alone. */
export async function loadTradeEntry(
  db: SupabaseClient,
  tradeContactId: string | null,
): Promise<{ name: string | null; email: string | null; mayEnterAlone: boolean }> {
  if (!tradeContactId) return { name: null, email: null, mayEnterAlone: false };
  const { data } = await db
    .from("trade_contacts")
    .select("name, email, may_enter_alone")
    .eq("id", tradeContactId)
    .maybeSingle();
  const t = data as { name: string | null; email: string | null; may_enter_alone: boolean | null } | null;
  return { name: t?.name ?? null, email: t?.email ?? null, mayEnterAlone: !!t?.may_enter_alone };
}

/** S866: jobs added to this building visit (phase 2 item 4). */
export async function loadFoldedJobs(
  db: SupabaseClient,
  appointmentId: string,
): Promise<(FoldedJob & { status: FoldStatus | null; unitAddress: string | null })[]> {
  const { data } = await db
    .from("work_orders")
    .select("id, title, property_id, visit_enters_units, visit_fold_status, property:properties(address)")
    .eq("visit_appointment_id", appointmentId)
    .in("status", ["open", "assigned", "in_progress"])
    .order("visit_folded_at", { ascending: true });
  return ((data ?? []) as any[]).map((r) => {
    const prop = Array.isArray(r.property) ? r.property[0] : r.property;
    return {
      id: r.id,
      title: String(r.title ?? ""),
      property_id: r.property_id ?? null,
      enters_units: !!r.visit_enters_units,
      status: (r.visit_fold_status ?? null) as FoldStatus | null,
      unitAddress: prop?.address ?? null,
    };
  });
}

export type NoticeSummary = { emailed: number; toPrint: number; valid: boolean; reason: string | null };

/**
 * Send every unit its notice of entry (or, under 24 hours / outside 8 to 8, a
 * visit message that says it is not a notice) and log one entry_notices row
 * per unit. Email only where the tenancy has written consent to email notices;
 * otherwise the row is logged as "print" for the landlord to post or hand over.
 */
export async function sendVisitNotices(
  db: SupabaseClient,
  org: VisitOrg,
  appointmentId: string,
  jobTitle: string,
  w: VisitWindow,
  units: VisitUnitRow[],
  kind: "notice" | "update" = "notice",
  tradeContactId: string | null = null,
): Promise<NoticeSummary> {
  const trade = await loadTradeEntry(db, tradeContactId);
  // S866: a unit's notice names every added job that goes into that unit.
  const folded = await loadFoldedJobs(db, appointmentId);
  const check = checkNotice(w, org.booking_timezone);
  const valid = check.valid;
  const reason = check.valid ? null : check.reason;
  let emailed = 0;
  let toPrint = 0;
  for (const u of units) {
    const fit = unitFit(u, { date: w.date, start_minute: w.start, end_minute: w.end });
    const access = unitAccess(fit, u.entry_ok);
    const primary = primaryTenant(u.tenants);
    const first = ((primary?.name ?? "").trim().split(/\s+/)[0]) || "there";
    const text = noticeText({
      orgName: org.name ?? "",
      jobTitle: unitVisitTitle(jobTitle, extraJobsForUnit(u.property_id, folded)),
      unitAddress: u.address,
      date: w.date,
      start: w.start,
      end: w.end,
      expectedMinute: u.expected_minute,
      access,
      valid,
      firstName: first,
      contactName: org.name,
      contactPhone: (org.showing_arrival_phone || org.public_contact_phone || "").trim() || null,
      tradeEntersAlone: trade.mayEnterAlone ? trade.name || "The technician" : null,
    });
    const recipients = u.email_notice_consent ? emailsOf(u) : [];
    let sent = 0;
    for (const r of recipients) {
      const res = await sendTenantMessageEmail({
        tenant_email: r.email,
        tenant_name: r.name,
        org_name: org.name,
        brand_color: org.brand_color,
        logo_url: org.logo_url,
        reply_to_email: org.reply_to_email,
        subject: text.subject,
        body: text.body,
      });
      if (res.sent) sent++;
    }
    const method = sent > 0 ? "email" : "print";
    if (sent > 0) emailed++;
    else toPrint++;
    await db.from("entry_notices").insert({
      organization_id: org.id,
      appointment_id: appointmentId,
      unit_id: u.id,
      property_id: u.property_id,
      kind: valid ? kind : "info",
      valid_notice: valid,
      entry_date: w.date,
      window_start_minute: w.start,
      window_end_minute: w.end,
      method,
      sent_to: sent,
      subject: text.subject.slice(0, 300),
      body: text.body.slice(0, 6000),
      reason,
    });
  }
  return { emailed, toPrint, valid, reason };
}

/** Plain message to every unit (cancel, or a move inside the noticed window),
 * logged. Uses email where the unit has any email on file: these are courtesy
 * updates, not notices. */
export async function sendVisitMessage(
  db: SupabaseClient,
  org: VisitOrg,
  appointmentId: string,
  units: VisitUnitRow[],
  kind: "update" | "cancel" | "move_ask" | "added_ask",
  make: (u: VisitUnitRow, first: string) => { subject: string; body: string; cta?: { url: string; label: string } },
): Promise<number> {
  let emailed = 0;
  for (const u of units) {
    const first = ((primaryTenant(u.tenants)?.name ?? "").trim().split(/\s+/)[0]) || "there";
    const text = make(u, first);
    let sent = 0;
    for (const r of emailsOf(u)) {
      const res = await sendTenantMessageEmail({
        tenant_email: r.email,
        tenant_name: r.name,
        org_name: org.name,
        brand_color: org.brand_color,
        logo_url: org.logo_url,
        reply_to_email: org.reply_to_email,
        subject: text.subject,
        body: text.body,
        cta_url: text.cta?.url ?? null,
        cta_label: text.cta?.label ?? null,
      });
      if (res.sent) sent++;
    }
    if (sent > 0) emailed++;
    await db.from("entry_notices").insert({
      organization_id: org.id,
      appointment_id: appointmentId,
      unit_id: u.id,
      property_id: u.property_id,
      kind,
      valid_notice: false,
      method: sent > 0 ? "email" : "print",
      sent_to: sent,
      subject: text.subject.slice(0, 300),
      body: text.body.slice(0, 6000),
    });
  }
  return emailed;
}

const LIVE_DISPATCH = ["accepted", "quoted", "scheduled"];

/** S866: the trade's /job link for this work order, when a live, unexpired
 * dispatch to this same trade exists. Never creates a dispatch. */
export async function liveTradeJobUrl(
  db: SupabaseClient,
  orgId: string,
  workOrderId: string,
  tradeContactId: string,
): Promise<string | null> {
  const { data } = await db
    .from("work_order_dispatches")
    .select("trade_access_token, token_expires_at, updated_at")
    .eq("organization_id", orgId)
    .eq("work_order_id", workOrderId)
    .eq("trade_contact_id", tradeContactId)
    .in("dispatch_status", LIVE_DISPATCH)
    .not("trade_access_token", "is", null)
    .order("updated_at", { ascending: false })
    .limit(1);
  const d = ((data ?? []) as { trade_access_token: string | null; token_expires_at: string | null }[])[0];
  if (!d?.trade_access_token || !d.token_expires_at || Date.parse(d.token_expires_at) <= Date.now()) return null;
  return tradeJobUrl(APP_URL, d.trade_access_token);
}

/** One consolidated email to the job's trade. Returns false when the trade
 * has no email. No lockbox or door codes are included. */
export async function sendTradeVisitEmail(
  db: SupabaseClient,
  org: VisitOrg,
  p: {
    tradeContactId: string | null;
    /** S866: to find the trade's live job link, if the job was sent to it. */
    workOrderId?: string | null;
    /** S866: to list the jobs added to this visit. */
    appointmentId?: string | null;
    updated?: boolean;
    jobTitle: string;
    scope: string | null;
    buildingKey: string;
    w: VisitWindow;
    units: VisitUnitRow[];
  },
): Promise<boolean> {
  if (!p.tradeContactId) return false;
  const t = await loadTradeEntry(db, p.tradeContactId);
  const email = (t.email ?? "").trim();
  if (!/@/.test(email)) return false;
  const notes = (await loadBuildingNotes(db, org.id, [p.buildingKey])).get(p.buildingKey) ?? [];
  const jobUrl = p.workOrderId ? await liveTradeJobUrl(db, org.id, p.workOrderId, p.tradeContactId) : null;
  const folded = p.appointmentId ? await loadFoldedJobs(db, p.appointmentId) : [];
  // S881c: which units have a valid written notice that covers this window.
  // Only a notice that was emailed counts: one logged for the landlord to
  // print may not have reached the tenant yet. A notice from before the visit
  // was last cancelled does not count either. If the log cannot be read, no
  // unit counts as noticed: the trade is told to go in only where the tenant
  // is home or said yes.
  const noticed = new Set<string>();
  if (p.appointmentId) {
    const { data: logged, error: logErr } = await db
      .from("entry_notices")
      .select("unit_id, kind, valid_notice, method, sent_to, entry_date, window_start_minute, window_end_minute, created_at")
      .eq("organization_id", org.id)
      .eq("appointment_id", p.appointmentId);
    if (logErr) console.error("[building-visit] notice log not read:", logErr.message);
    for (const id of noticedUnitIds((logErr ? [] : logged ?? []) as NoticeLogRow[], { date: p.w.date, start: p.w.start, end: p.w.end })) noticed.add(id);
  }
  const text = tradeVisitText({
    orgName: org.name ?? "",
    jobTitle: p.jobTitle,
    building: splitAddressUnit(p.units[0]?.address ?? null).street,
    date: p.w.date,
    start: p.w.start,
    end: p.w.end,
    units: p.units.map((u) => ({
      address: u.address,
      order: u.visit_order,
      expectedMinute: u.expected_minute,
      jobMinutes: u.job_minutes,
      access: unitAccess(unitFit(u, { date: p.w.date, start_minute: p.w.start, end_minute: p.w.end }), u.entry_ok),
      mustAccess: u.must_access,
      note: u.access_note,
      entry: entryBasis({
        validNoticeCoversWindow: noticed.has(u.id),
        entryOk: u.entry_ok,
        moveAskedAt: u.move_asked_at,
        moveAnswer: u.move_answer,
      }),
    })),
    buildingNotes: notes.map((n) => `${n.label}: ${n.body}`),
    scope: p.scope,
    landlordPhone: (org.showing_arrival_phone || org.public_contact_phone || "").trim() || null,
    mayEnterAlone: t.mayEnterAlone,
    jobUrl,
    extraJobs: tradeExtraLines(folded),
    updated: !!p.updated,
  });
  const res = await sendTenantMessageEmail({
    tenant_email: email,
    tenant_name: t.name ?? null,
    cta_url: jobUrl,
    cta_label: jobUrl ? "Open the job" : null,
    org_name: org.name,
    brand_color: org.brand_color,
    logo_url: org.logo_url,
    reply_to_email: org.reply_to_email,
    subject: text.subject,
    body: text.body,
  });
  return res.sent;
}

export type HeadsUpSummary = { texted: number; emailed: number; nothing: number };

/**
 * S865: tell every unit that asked for a heads-up that the technician is on
 * the way. Text first (when the account texts tenants, the tenant has a phone
 * and has not opted out); else email any address on file (a courtesy, not a
 * notice, so email consent is not needed). One entry_notices row per unit,
 * kind 'heads_up'. `db` must be able to insert entry_notices for the org (the
 * signed-in client, or the admin client on the trade's job link).
 */
export async function sendVisitHeadsUp(
  db: SupabaseClient,
  org: VisitOrg & { sms_enabled?: boolean | null; plan?: string | null },
  appointmentId: string,
  units: VisitUnitRow[],
  minutes: number,
  by: "landlord" | "trade",
): Promise<HeadsUpSummary> {
  const smsOk = org.sms_enabled === true && canUseRepairSms(org.plan) && smsLive();
  const positions = visitPositions(units);
  const asked = units.filter((u) => u.heads_up);
  const summary: HeadsUpSummary = { texted: 0, emailed: 0, nothing: 0 };
  for (const u of asked) {
    const position = positions.get(u.id) ?? null;
    const first = ((primaryTenant(u.tenants)?.name ?? "").trim().split(/\s+/)[0]) || "there";
    const smsBody = visitHeadsUpSms({
      org_name: org.name,
      property_address: u.address,
      minutes,
      position,
      total: units.length,
      expected_label: u.expected_minute != null ? formatClock(u.expected_minute) : null,
    });
    let texted = 0;
    if (smsOk) {
      const phones = new Set<string>();
      for (const t of u.tenants) {
        if (t.sms_opt_out) continue;
        const e164 = normalizePhoneE164(t.phone);
        if (e164) phones.add(e164);
      }
      for (const to of phones) {
        const r = await sendSms({ organizationId: org.id, to, body: smsBody });
        if (r.sent) texted++;
      }
    }
    let emailed = 0;
    let mail: { subject: string; body: string } | null = null;
    if (texted === 0) {
      mail = headsUpEmailText({
        orgName: org.name ?? "",
        firstName: first,
        unitAddress: u.address,
        minutes,
        position,
        total: units.length,
        expectedMinute: u.expected_minute,
      });
      for (const r of emailsOf(u)) {
        const res = await sendTenantMessageEmail({
          tenant_email: r.email,
          tenant_name: r.name,
          org_name: org.name,
          brand_color: org.brand_color,
          logo_url: org.logo_url,
          reply_to_email: org.reply_to_email,
          subject: mail.subject,
          body: mail.body,
        });
        if (res.sent) emailed++;
      }
    }
    const method = texted > 0 ? "text" : emailed > 0 ? "email" : "none";
    if (method === "text") summary.texted++;
    else if (method === "email") summary.emailed++;
    else summary.nothing++;
    await db.from("entry_notices").insert({
      organization_id: org.id,
      appointment_id: appointmentId,
      unit_id: u.id,
      property_id: u.property_id,
      kind: "heads_up",
      valid_notice: false,
      method,
      sent_to: texted || emailed,
      subject: (mail?.subject ?? `On the way: about ${minutes} minutes`).slice(0, 300),
      body: (method === "text" ? smsBody : mail?.body ?? smsBody).slice(0, 6000),
      reason: by === "trade" ? "pressed by the trade" : "pressed by the landlord",
    });
  }
  return summary;
}

/** When the last heads-up for this appointment went (ms), or null. */
export async function lastHeadsUpAt(db: SupabaseClient, appointmentId: string): Promise<number | null> {
  const { data } = await db
    .from("entry_notices")
    .select("created_at")
    .eq("appointment_id", appointmentId)
    .eq("kind", "heads_up")
    .order("created_at", { ascending: false })
    .limit(1);
  const row = ((data ?? []) as { created_at: string }[])[0];
  return row ? Date.parse(row.created_at) : null;
}
