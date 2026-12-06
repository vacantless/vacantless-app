// ============================================================================
// S865: the trade presses "on my way" on its job link (/job/<token>). The
// trade has no account, so everything is re-derived from the dispatch token
// with the service-role client: the dispatch must be live and unexpired, the
// job building-wide, and the visit booked for today in the account's time
// zone. Units are read from the appointment, never from the request.
// ============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadVisitUnits, type VisitUnitRow } from "@/lib/visit-units-server";
import { lastHeadsUpAt, sendVisitHeadsUp, type HeadsUpSummary, type VisitOrg } from "@/lib/building-visit-server";
import { headsUpCheck, isoDateInTz, type HeadsUpBlock } from "@/lib/entry-notice";

const LIVE = new Set(["accepted", "quoted", "scheduled"]);

type Ctx = {
  org: VisitOrg & { sms_enabled: boolean | null; plan: string | null };
  appointmentId: string;
  chosenDate: string;
  units: VisitUnitRow[];
};

export async function loadTradeHeadsUpContext(admin: SupabaseClient, token: string): Promise<Ctx | null> {
  const t = (token ?? "").trim();
  if (t.length < 20) return null;
  const { data: disp } = await admin
    .from("work_order_dispatches")
    .select("organization_id, work_order_id, dispatch_status, token_expires_at")
    .eq("trade_access_token", t)
    .maybeSingle();
  const d = disp as { organization_id: string; work_order_id: string; dispatch_status: string; token_expires_at: string } | null;
  if (!d || !LIVE.has(d.dispatch_status) || Date.parse(d.token_expires_at) <= Date.now()) return null;
  const { data: wo } = await admin
    .from("work_orders")
    .select("property_id, building_key, organization_id")
    .eq("id", d.work_order_id)
    .maybeSingle();
  const w = wo as { property_id: string | null; building_key: string | null; organization_id: string } | null;
  if (!w || w.property_id || !w.building_key || w.organization_id !== d.organization_id) return null;
  const { data: appts } = await admin
    .from("work_order_appointments")
    .select("id, chosen_date")
    .eq("work_order_id", d.work_order_id)
    .eq("organization_id", d.organization_id)
    .not("chosen_date", "is", null)
    .order("updated_at", { ascending: false })
    .limit(1);
  const a = ((appts ?? []) as { id: string; chosen_date: string }[])[0];
  if (!a) return null;
  const { data: org } = await admin
    .from("organizations")
    .select("id, name, brand_color, logo_url, reply_to_email, booking_timezone, public_contact_phone, showing_arrival_phone, sms_enabled, plan")
    .eq("id", d.organization_id)
    .maybeSingle();
  if (!org) return null;
  const units = await loadVisitUnits(admin, a.id);
  return { org: org as Ctx["org"], appointmentId: a.id, chosenDate: a.chosen_date, units };
}

/** What the job page shows: null = no button; otherwise how many asked and
 * whether it is the visit day. */
export async function tradeHeadsUpState(
  admin: SupabaseClient,
  token: string,
): Promise<{ asked: number; today: boolean } | null> {
  const ctx = await loadTradeHeadsUpContext(admin, token);
  if (!ctx) return null;
  const asked = ctx.units.filter((u) => u.heads_up).length;
  if (asked === 0) return null;
  return { asked, today: ctx.chosenDate === isoDateInTz(Date.now(), ctx.org.booking_timezone) };
}

export async function tradePressedOnTheWay(
  admin: SupabaseClient,
  token: string,
  minutes: number,
): Promise<{ ok: true; summary: HeadsUpSummary } | { ok: false; reason: HeadsUpBlock | "not_found" }> {
  const ctx = await loadTradeHeadsUpContext(admin, token);
  if (!ctx) return { ok: false, reason: "not_found" };
  const nowMs = Date.now();
  const check = headsUpCheck({
    chosenDate: ctx.chosenDate,
    todayIso: isoDateInTz(nowMs, ctx.org.booking_timezone),
    units: ctx.units,
    lastHeadsUpAtMs: await lastHeadsUpAt(admin, ctx.appointmentId),
    nowMs,
  });
  if (!check.ok) return { ok: false, reason: check.block };
  const summary = await sendVisitHeadsUp(admin, ctx.org, ctx.appointmentId, ctx.units, minutes, "trade");
  return { ok: true, summary };
}
