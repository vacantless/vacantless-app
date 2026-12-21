// S882a: loads the open-matters picture (lib/matters.ts) for one account.
// Reads through the caller's signed-in client (RLS) and every query carries
// the account id. Writes nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildClock } from "./ontario-clock";
import { clockLeaseLabel, loadClockTenancies } from "./ontario-clock-server";
import { loadGuidelineLookup } from "./guideline-server";
import { loadWhoPaid } from "./who-paid-server";
import { monthWords, shiftMonth } from "./who-paid";
import { incidentCategoryLabel } from "./incident-reports";
import { buildMatters, clockMatters, draftMatter, jobMatter, rentMatters, reportMatter, type Matter, type MatterJob, type MattersPicture } from "./matters";

type ReportRow = {
  id: string;
  property_id: string | null;
  tenancy_id: string | null;
  category: string | null;
  description: string | null;
  submitted_at: string | null;
  emergency_kind: string | null;
  property: { address: string | null } | null;
};
type JobRow = {
  id: string;
  property_id: string | null;
  tenancy_id: string | null;
  trade_contact_id: string | null;
  title: string | null;
  priority: string | null;
  status: string;
  reported_on: string | null;
  scheduled_for: string | null;
  created_at: string | null;
  building_key: string | null;
  visit_appointment_id: string | null;
  property: { address: string | null } | null;
};
type DispatchRow = {
  work_order_id: string;
  dispatch_status: string;
  trade_name_snapshot: string | null;
  offered_at: string | null;
  accepted_at: string | null;
  quote_cents: number | null;
  proposed_date: string | null;
  scheduled_for: string | null;
  created_at: string | null;
};
type VisitRow = { id: string; work_order_id: string; status: string; chosen_date: string | null };
type VisitUnitRow = { appointment_id: string; link_sent_at: string | null; answered_at: string | null; followup_count: number | null; followup_last_at: string | null };
type DraftRow = { id: string; tenancy_id: string | null; property_id: string | null; tenant_name: string | null; subject: string | null; created_at: string | null };

/** The Toronto calendar day of a timestamp, so an evening event is not read a day late. */
export function torontoDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Toronto" }) : null;
}

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function loadMatters(supabase: SupabaseClient, orgId: string, today: string, nowMs: number): Promise<MattersPicture> {
  const month = `${today.slice(0, 7)}-01`;
  const lastMonth = shiftMonth(month, -1);
  let incomplete = false;
  const rows = <T,>(r: { data: unknown; error: unknown }): T[] => {
    if (r.error) incomplete = true;
    return (r.data ?? []) as T[];
  };

  const [reportRes, jobRes, draftRes, whoPaid, whoPaidLast, tenancies, guideline] = await Promise.all([
    supabase
      .from("incident_reports")
      .select("id,property_id,tenancy_id,category,description,submitted_at,emergency_kind,property:properties(address)")
      .eq("organization_id", orgId)
      .in("status", ["submitted", "under_review"])
      .limit(500),
    supabase
      .from("work_orders")
      .select("id,property_id,tenancy_id,trade_contact_id,title,priority,status,reported_on,scheduled_for,created_at,building_key,visit_appointment_id,property:properties(address)")
      .eq("organization_id", orgId)
      .in("status", ["open", "assigned", "in_progress"])
      .limit(500),
    supabase
      .from("pending_tenant_messages")
      .select("id,tenancy_id,property_id,tenant_name,subject,created_at")
      .eq("organization_id", orgId)
      .eq("status", "pending")
      .limit(500),
    loadWhoPaid(supabase, orgId, month, today),
    loadWhoPaid(supabase, orgId, lastMonth, today),
    loadClockTenancies(supabase, orgId),
    loadGuidelineLookup(supabase),
  ]);
  const reports = rows<ReportRow>(reportRes);
  const jobs = rows<JobRow>(jobRes);
  const drafts = rows<DraftRow>(draftRes);

  const jobIds = jobs.map((j) => j.id);
  const visitIds = [...new Set(jobs.map((j) => j.visit_appointment_id).filter((v): v is string => !!v))];
  const tradeIds = [...new Set(jobs.map((j) => j.trade_contact_id).filter((v): v is string => !!v))];
  const [dispatchParts, ownVisitParts, foldedVisitParts, tradeParts] = await Promise.all([
    Promise.all(
      chunks(jobIds, 100).map((ids) =>
        supabase
          .from("work_order_dispatches")
          .select("work_order_id,dispatch_status,trade_name_snapshot,offered_at,accepted_at,quote_cents,proposed_date,scheduled_for,created_at")
          .eq("organization_id", orgId)
          .in("work_order_id", ids)
          .order("created_at", { ascending: false })
          .limit(2000),
      ),
    ),
    Promise.all(
      chunks(jobIds, 100).map((ids) =>
        supabase.from("work_order_appointments").select("id,work_order_id,status,chosen_date").eq("organization_id", orgId).in("work_order_id", ids).neq("status", "cancelled").limit(2000),
      ),
    ),
    Promise.all(
      chunks(visitIds, 100).map((ids) =>
        supabase.from("work_order_appointments").select("id,work_order_id,status,chosen_date").eq("organization_id", orgId).in("id", ids).neq("status", "cancelled").limit(2000),
      ),
    ),
    Promise.all(chunks(tradeIds, 100).map((ids) => supabase.from("trade_contacts").select("id,name").eq("organization_id", orgId).in("id", ids).limit(2000))),
  ]);
  const dispatches = dispatchParts.flatMap((r) => rows<DispatchRow>(r)).sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const visits = [...ownVisitParts, ...foldedVisitParts].flatMap((r) => rows<VisitRow>(r));
  const tradeName = new Map(tradeParts.flatMap((r) => rows<{ id: string; name: string | null }>(r)).map((t) => [t.id, t.name]));
  const visitIdList = [...new Set(visits.map((v) => v.id))];
  const unitParts = await Promise.all(
    chunks(visitIdList, 100).map((ids) =>
      supabase.from("work_order_appointment_units").select("appointment_id,link_sent_at,answered_at,followup_count,followup_last_at").eq("organization_id", orgId).in("appointment_id", ids).limit(5000),
    ),
  );
  const units = unitParts.flatMap((r) => rows<VisitUnitRow>(r));

  const latestByJob = new Map<string, DispatchRow>();
  for (const d of dispatches) if (!latestByJob.has(d.work_order_id)) latestByJob.set(d.work_order_id, d);
  const visitById = new Map(visits.map((v) => [v.id, v]));
  const visitByJob = new Map(visits.map((v) => [v.work_order_id, v]));

  const all: Matter[] = [];
  for (const r of reports) {
    all.push(
      reportMatter(
        {
          id: r.id,
          propertyId: r.property_id,
          tenancyId: r.tenancy_id,
          where: r.property?.address?.trim() || "A rental",
          categoryLabel: incidentCategoryLabel(r.category ?? "general"),
          description: r.description,
          submittedAt: torontoDay(r.submitted_at),
          emergency: !!r.emergency_kind,
        },
        today,
      ),
    );
  }
  for (const j of jobs) {
    const d = latestByJob.get(j.id) ?? null;
    const v = (j.visit_appointment_id ? visitById.get(j.visit_appointment_id) : undefined) ?? visitByJob.get(j.id) ?? null;
    const asked = v ? units.filter((u) => u.appointment_id === v.id && u.link_sent_at) : [];
    const quietUnits = asked.filter((u) => !u.answered_at);
    const job: MatterJob = {
      id: j.id,
      propertyId: j.property_id,
      tenancyId: j.tenancy_id,
      where: j.property?.address?.trim() || j.building_key?.trim() || "A rental",
      title: j.title?.trim() || "Repair",
      priority: j.priority,
      status: j.status,
      startedOn: j.reported_on ?? torontoDay(j.created_at),
      assignedTradeName: j.trade_contact_id ? tradeName.get(j.trade_contact_id) ?? null : null,
      scheduledFor: j.scheduled_for,
      latest: d
        ? {
            status: d.dispatch_status,
            tradeName: d.trade_name_snapshot,
            offeredAt: d.offered_at,
            acceptedOn: torontoDay(d.accepted_at),
            quoteCents: d.quote_cents,
            proposedDate: d.proposed_date,
            scheduledFor: d.scheduled_for,
          }
        : null,
      visit: v
        ? {
            status: v.status,
            date: v.chosen_date,
            unitsAsked: asked.length,
            unitsAnswered: asked.length - quietUnits.length,
            askedOn:
              asked
                .map((u) => torontoDay(u.link_sent_at))
                .filter((x): x is string => !!x)
                .sort()[0] ?? null,
            remindersSent: quietUnits.length ? Math.min(...quietUnits.map((u) => u.followup_count ?? 0)) : 0,
            lastReminderOn:
              quietUnits
                .map((u) => torontoDay(u.followup_last_at))
                .filter((x): x is string => !!x)
                .sort()
                .pop() ?? null,
          }
        : null,
    };
    all.push(jobMatter(job, today, nowMs));
  }
  all.push(...rentMatters(whoPaidLast, today, monthWords(lastMonth), true));
  all.push(...rentMatters(whoPaid, today, monthWords(month)));
  const byId = new Map(tenancies.map((t) => [t.id, t]));
  all.push(...clockMatters(buildClock(tenancies, today, guideline), (id) => clockLeaseLabel(byId.get(id))));
  for (const m of drafts) all.push(draftMatter({ id: m.id, tenancyId: m.tenancy_id, propertyId: m.property_id, tenantName: m.tenant_name, subject: m.subject, createdAt: torontoDay(m.created_at) }, today));

  return buildMatters(all, incomplete);
}
