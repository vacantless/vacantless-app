// ============================================================================
// S865 (phase 2 item 2): building-visit follow-ups, run inside the repair-visit
// reminder sweep (app/api/cron/appointment-reminder). Rules are pure in
// lib/entry-notice.ts (followupDue, bestWindowBlockers). Service-role client;
// every row is scoped by the org it was read under.
// ============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "crypto";
import { sendTenantMessageEmail } from "@/lib/email";
import { loadVisitUnits, type VisitUnitRow } from "@/lib/visit-units-server";
import { primaryTenant } from "@/lib/visit-units";
import { normalizeWindows, formatIsoDateShort, type DayWindow } from "@/lib/repair-scheduling";
import { windowStartMs } from "@/lib/building-visit-server";
import {
  followupDue,
  followupHoursOk,
  bestWindowBlockers,
  followupEmailText,
  blockerEmailText,
} from "@/lib/entry-notice";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://app.vacantless.com";

export type FollowupOrg = {
  id: string;
  name: string | null;
  brand_color: string | null;
  logo_url: string | null;
  reply_to_email: string | null;
  booking_timezone: string | null;
  visit_followup_enabled?: boolean | null;
};

export type FollowupSummary = { reminded: number; asked: number; details: Record<string, unknown>[] };

async function freshLink(db: SupabaseClient, u: VisitUnitRow, dry: boolean): Promise<string> {
  let token = u.access_token;
  if (!token || !u.token_expires_at || Date.parse(u.token_expires_at) < Date.now() + 2 * 86_400_000) {
    token = randomBytes(24).toString("base64url");
    if (!dry) {
      await db
        .from("work_order_appointment_units")
        .update({ access_token: token, token_expires_at: new Date(Date.now() + 21 * 86_400_000).toISOString() })
        .eq("id", u.id);
    }
  }
  return `${APP_URL}/repair/${token}`;
}

async function emailUnit(
  org: FollowupOrg,
  u: VisitUnitRow,
  text: (first: string) => { subject: string; body: string },
  link: string,
): Promise<number> {
  let sent = 0;
  for (const t of u.tenants) {
    const email = (t.email ?? "").trim();
    if (!/@/.test(email)) continue;
    const first = ((t.name ?? primaryTenant(u.tenants)?.name ?? "").trim().split(/\s+/)[0]) || "there";
    const m = text(first);
    const res = await sendTenantMessageEmail({
      tenant_email: email,
      tenant_name: t.name,
      org_name: org.name,
      brand_color: org.brand_color,
      logo_url: org.logo_url,
      reply_to_email: org.reply_to_email,
      subject: m.subject,
      body: m.body,
      cta_url: link,
      cta_label: "Update my times",
    });
    if (res.sent) sent++;
  }
  return sent;
}

/** One org's building visits that are still being arranged. */
export async function runVisitFollowupsForOrg(
  db: SupabaseClient,
  org: FollowupOrg,
  opts: { nowMs: number; dry: boolean },
): Promise<FollowupSummary> {
  const out: FollowupSummary = { reminded: 0, asked: 0, details: [] };
  if (org.visit_followup_enabled === false) return out;
  if (!followupHoursOk(opts.nowMs, org.booking_timezone)) return out;

  const { data: appts } = await db
    .from("work_order_appointments")
    .select("id, supplier_windows, chosen_date, status, work_order:work_orders!work_order_appointments_work_order_id_fkey!inner(title, status, property_id, building_key)")
    .eq("organization_id", org.id)
    .is("chosen_date", null)
    .in("status", ["collecting", "proposed"]);

  for (const raw of (appts ?? []) as any[]) {
    const wo = Array.isArray(raw.work_order) ? raw.work_order[0] : raw.work_order;
    if (!wo || wo.property_id || !wo.building_key) continue;
    if (wo.status === "completed" || wo.status === "cancelled") continue;
    const title = String(wo.title ?? "").trim() || "the visit";
    const units = await loadVisitUnits(db, raw.id);
    if (units.length === 0 || !units.some((u) => !!u.link_sent_at)) continue;

    // 1. Reminders to units that have not answered.
    for (const u of units) {
      if (!followupDue(u, opts.nowMs)) continue;
      const nth = u.followup_count + 1;
      const link = await freshLink(db, u, opts.dry);
      const sent = opts.dry
        ? u.tenants.filter((t) => /@/.test(t.email ?? "")).length
        : await emailUnit(org, u, (first) => followupEmailText({ firstName: first, jobTitle: title, unitAddress: u.address, nth }), link);
      if (!opts.dry) {
        // Counted even when no email is on file, so the sweep doesn't retry
        // every 15 minutes; the panel shows "no email" for that unit already.
        await db
          .from("work_order_appointment_units")
          .update({ followup_count: nth, followup_last_at: new Date(opts.nowMs).toISOString(), updated_at: new Date(opts.nowMs).toISOString() })
          .eq("id", u.id);
      }
      if (sent > 0) out.reminded++;
      out.details.push({ appt: raw.id, unit: u.id, kind: "reminder", nth, sent, dry: opts.dry });
    }

    // 2. Ask the units blocking the best of the trade's windows.
    const windows: DayWindow[] = normalizeWindows(Array.isArray(raw.supplier_windows) ? raw.supplier_windows : []);
    if (windows.length === 0) continue;
    const pick = bestWindowBlockers(
      units,
      windows,
      (w) => windowStartMs({ date: w.date, start: w.start_minute, end: w.end_minute }, org.booking_timezone),
      opts.nowMs,
    );
    if (!pick) continue;
    for (const id of pick.blockers) {
      const u = units.find((x) => x.id === id);
      if (!u || u.blocker_asked_key === pick.key) continue;
      const link = await freshLink(db, u, opts.dry);
      const sent = opts.dry
        ? u.tenants.filter((t) => /@/.test(t.email ?? "")).length
        : await emailUnit(
            org,
            u,
            (first) =>
              blockerEmailText({
                firstName: first,
                jobTitle: title,
                unitAddress: u.address,
                window: pick.window,
                dateLabel: formatIsoDateShort(pick.window.date),
              }),
            link,
          );
      if (!opts.dry) {
        await db
          .from("work_order_appointment_units")
          .update({ blocker_asked_key: pick.key, blocker_asked_at: new Date(opts.nowMs).toISOString(), updated_at: new Date(opts.nowMs).toISOString() })
          .eq("id", u.id);
      }
      if (sent > 0) out.asked++;
      out.details.push({ appt: raw.id, unit: u.id, kind: "blocker_ask", window: pick.key, sent, dry: opts.dry });
    }
  }
  return out;
}
