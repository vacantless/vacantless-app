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
  unitAccess,
  unitFit,
  type NoticeCheck,
} from "@/lib/entry-notice";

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
      jobTitle,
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
  kind: "update" | "cancel" | "move_ask",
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

/** One consolidated email to the job's trade. Returns false when the trade
 * has no email. No lockbox or door codes are included. */
export async function sendTradeVisitEmail(
  db: SupabaseClient,
  org: VisitOrg,
  p: {
    tradeContactId: string | null;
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
      access: unitAccess(unitFit(u, { date: p.w.date, start_minute: p.w.start, end_minute: p.w.end }), u.entry_ok),
      mustAccess: u.must_access,
      note: u.access_note,
    })),
    buildingNotes: notes.map((n) => `${n.label}: ${n.body}`),
    scope: p.scope,
    landlordPhone: (org.showing_arrival_phone || org.public_contact_phone || "").trim() || null,
    mayEnterAlone: t.mayEnterAlone,
  });
  const res = await sendTenantMessageEmail({
    tenant_email: email,
    tenant_name: t.name ?? null,
    org_name: org.name,
    brand_color: org.brand_color,
    logo_url: org.logo_url,
    reply_to_email: org.reply_to_email,
    subject: text.subject,
    body: text.body,
  });
  return res.sent;
}
