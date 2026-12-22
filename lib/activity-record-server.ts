// S884a: loads the activity record (lib/activity-record.ts) for one account.
// Reads through the caller's signed-in client (RLS) and every query names the
// account. Writes nothing. A failed read marks the record incomplete, so a
// short tally is never shown as whole.
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildActivityRecord, type ActivityDispatch, type ActivityInput, type ActivityJobDone, type ActivityLead, type ActivityN1, type ActivityOfferBooking, type ActivityPayment, type ActivityRecord } from "./activity-record";
import { addDays } from "./matters";
import { loadMatters, torontoDay } from "./matters-server";

/** Days counted, today included. */
export const ACTIVITY_WINDOW_DAYS = 7;
const ROW_LIMIT = 500;

type Address = { address: string | null } | null;
type PaymentRow = { id: string; tenancy_id: string | null; amount_cents: number | null; source: string | null; note: string | null; period_month: string | null; created_at: string | null; tenancy: { property: Address } | null };
type LeadRow = { id: string; name: string | null; source: string | null; created_at: string | null; ingest_message_key: string | null };
type OfferRow = { id: string; lead_id: string | null; chosen_slot: string | null; responded_at: string | null; lead: { name: string | null } | null; showing: { outcome: string | null; scheduled_at: string | null } | null };
type DispatchRow = { id: string; work_order_id: string; trade_name_snapshot: string | null; schedule_confirmed_at: string | null; scheduled_for: string | null; completed_at: string | null; work_order: { title: string | null; status: string | null } | null };
type JobRow = { id: string; title: string | null; completed_on: string | null };
type TenancyRow = { id: string; n1_served_at: string | null; property: Address };

function jobName(title: string | null | undefined): string {
  const t = (title ?? "").trim();
  return t ? `"${t}"` : "a repair";
}

function whenLabel(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "a time to be set";
  const d = new Date(t);
  const day = d.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Toronto" });
  const time = d.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "America/Toronto" }).replace(/\./g, "").toLowerCase();
  return `${day}, ${time}`;
}

function dayLabel(isoDay: string | null): string | null {
  if (!isoDay || !/^\d{4}-\d{2}-\d{2}/.test(isoDay)) return null;
  return new Date(`${isoDay.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

export async function loadActivityRecord(supabase: SupabaseClient, orgId: string, today: string, nowMs: number): Promise<{ record: ActivityRecord; hasAnyRecord: boolean }> {
  const since = addDays(today, -(ACTIVITY_WINDOW_DAYS - 1));
  // A day of slack on timestamps: the Toronto day is worked out per row below.
  const sinceTs = `${addDays(since, -1)}T00:00:00Z`;
  let incomplete = false;
  const rows = <T,>(r: { data: unknown; error: unknown }): T[] => {
    if (r.error) incomplete = true;
    return (r.data ?? []) as T[];
  };

  const [payRes, leadRes, offerRes, dispRes, jobRes, n1Res, propCount, matters] = await Promise.all([
    // By the day the row was recorded, so rent entered today for an earlier day still shows.
    supabase
      .from("rent_payments")
      .select("id,tenancy_id,amount_cents,source,note,period_month,created_at,tenancy:tenancies(property:properties(address))")
      .eq("organization_id", orgId)
      .gte("created_at", sinceTs)
      .limit(ROW_LIMIT),
    supabase.from("leads").select("id,name,source,created_at,ingest_message_key").eq("organization_id", orgId).not("ingest_message_key", "is", null).gte("created_at", sinceTs).limit(ROW_LIMIT),
    supabase
      .from("viewing_offers")
      .select("id,lead_id,chosen_slot,responded_at,lead:leads(name),showing:showings(outcome,scheduled_at)")
      .eq("organization_id", orgId)
      .eq("status", "accepted")
      .not("showing_id", "is", null)
      .gte("responded_at", sinceTs)
      .limit(ROW_LIMIT),
    supabase
      .from("work_order_dispatches")
      .select("id,work_order_id,trade_name_snapshot,schedule_confirmed_at,scheduled_for,completed_at,work_order:work_orders(title,status)")
      .eq("organization_id", orgId)
      .or(`schedule_confirmed_at.gte.${sinceTs},completed_at.gte.${sinceTs}`)
      .limit(ROW_LIMIT),
    supabase.from("work_orders").select("id,title,completed_on").eq("organization_id", orgId).gte("completed_on", since).limit(ROW_LIMIT),
    supabase.from("tenancies").select("id,n1_served_at,property:properties(address)").eq("organization_id", orgId).gte("n1_served_at", sinceTs).limit(ROW_LIMIT),
    supabase.from("properties").select("id", { count: "exact", head: true }).eq("organization_id", orgId),
    loadMatters(supabase, orgId, today, nowMs),
  ]);
  if (matters.incomplete) incomplete = true;
  if (propCount.error) incomplete = true;

  const payRows = rows<PaymentRow>(payRes);
  const leadRows = rows<LeadRow>(leadRes);
  const offerRows = rows<OfferRow>(offerRes);
  const dispRows = rows<DispatchRow>(dispRes);
  const jobRows = rows<JobRow>(jobRes);
  const n1Rows = rows<TenancyRow>(n1Res);
  // A full page means there may be more: say so instead of showing a short count.
  if ([payRows, leadRows, offerRows, dispRows, jobRows, n1Rows].some((l) => l.length >= ROW_LIMIT)) incomplete = true;

  const payments: ActivityPayment[] = payRows.map((p) => ({
    id: p.id,
    tenancyId: p.tenancy_id,
    who: p.tenancy?.property?.address?.trim() || "a lease",
    amountCents: p.amount_cents ?? 0,
    source: p.source,
    note: p.note,
    day: torontoDay(p.created_at),
    periodMonth: p.period_month ? p.period_month.slice(0, 10) : null,
  }));
  // leads.source already holds the site's name as the landlord sees it.
  const leads: ActivityLead[] = leadRows.map((l) => ({ id: l.id, name: l.name, site: l.source, hasSiteMessageKey: !!l.ingest_message_key, day: torontoDay(l.created_at) }));
  const offerBookings: ActivityOfferBooking[] = offerRows.map((o) => ({
    offerId: o.id,
    leadId: o.lead_id,
    renter: o.lead?.name ?? null,
    // The time the renter picked, not a later move by the landlord.
    whenLabel: whenLabel(o.chosen_slot ?? o.showing?.scheduled_at ?? null),
    day: torontoDay(o.responded_at),
    // No viewing row any more, or a cancelled one, is not an outcome.
    cancelled: !o.showing || o.showing.outcome === "cancelled",
  }));
  const dispatches: ActivityDispatch[] = dispRows.map((d) => ({
    id: d.id,
    jobTitle: jobName(d.work_order?.title),
    trade: d.trade_name_snapshot,
    bookedDay: torontoDay(d.schedule_confirmed_at),
    bookedForLabel: dayLabel(d.scheduled_for),
    completedDay: torontoDay(d.completed_at),
    jobFinished: d.work_order?.status === "completed",
  }));
  const finishedByOffer = new Set(dispRows.filter((d) => d.completed_at && d.work_order?.status === "completed").map((d) => d.work_order_id));
  const jobsDone: ActivityJobDone[] = jobRows.map((j) => ({ id: j.id, title: jobName(j.title), completedDay: j.completed_on ? j.completed_on.slice(0, 10) : null, hasDispatch: finishedByOffer.has(j.id) }));
  const n1Served: ActivityN1[] = n1Rows.map((t) => ({ tenancyId: t.id, where: t.property?.address?.trim() || "a lease", servedDay: torontoDay(t.n1_served_at) }));

  const input: ActivityInput = { since, today, payments, leads, offerBookings, dispatches, jobsDone, n1Served, matters: [...matters.needsYou, ...matters.waiting, ...matters.comingUp] };
  const record = buildActivityRecord(input, incomplete);
  const hasAnyRecord = (propCount.count ?? 0) > 0 || record.items.length > 0;
  return { record, hasAnyRecord };
}
