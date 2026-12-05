// S859e: the yearly service-visit tier, run inside the compliance-calendar cron
// (no new cron path). For each active visit whose window is open and which has
// no job this season: open a repair job for the visit's trade at the building,
// stamp the visit, and email the landlord a link to the job.
//
// Once per season: the stamp (last_created_on) is written only after the job
// insert succeeds, and the update is conditional on the stamp not having moved,
// so two overlapping runs cannot both open a job.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getUserByIdCached } from "@/lib/auth-email-cache";
import { sendOrgNotification } from "@/lib/notifications-server";
import { resolveLeadNotifyEmails } from "@/lib/leads-notify";
import type { NotifyMember } from "@/lib/incident-reports";
import { localDateString } from "@/lib/leasing-snapshot";
import { buildBuildingOptions, buildingLabelFor } from "@/lib/building-notices";
import { buyListForJob } from "@/lib/building-book";
import { loadBuyListsByBuilding } from "@/lib/building-book-server";
import { isVisitJobDue, MONTH_NAMES, visitJobDescription, visitJobTitle } from "@/lib/service-visits";

export const SERVICE_VISIT_EVENT_KEY = "leasing.landlord_service_visit_due";

export type ServiceVisitTierResult = {
  checked: number;
  opened: number;
  errors: number;
  details: Array<Record<string, unknown>>;
};

type VisitRow = {
  id: string;
  organization_id: string;
  building_key: string;
  label: string;
  category: string;
  trade_contact_id: string | null;
  due_month: number;
  notes: string | null;
  active: boolean;
  last_created_on: string | null;
};

function one<T>(rel: T | T[] | null | undefined): T | null {
  if (Array.isArray(rel)) return rel[0] ?? null;
  return rel ?? null;
}

export async function runServiceVisitTier(
  admin: SupabaseClient,
  opts: { nowMs: number; dry: boolean; onlyOrg: string | null; appUrl: string },
): Promise<ServiceVisitTierResult> {
  const out: ServiceVisitTierResult = { checked: 0, opened: 0, errors: 0, details: [] };

  let q = admin
    .from("service_visits")
    .select(
      "id, organization_id, building_key, label, category, trade_contact_id, due_month, notes, active, last_created_on",
    )
    .eq("active", true);
  if (opts.onlyOrg) q = q.eq("organization_id", opts.onlyOrg);
  const { data: rows, error } = await q;
  if (error) {
    // Table missing (deploy before migration 0350) or a read error: skip quietly.
    out.details.push({ tier: "service_visits", skipped: error.message });
    return out;
  }
  const visits = (rows ?? []) as VisitRow[];
  if (visits.length === 0) return out;

  const byOrg = new Map<string, VisitRow[]>();
  for (const v of visits) {
    const list = byOrg.get(v.organization_id) ?? [];
    list.push(v);
    byOrg.set(v.organization_id, list);
  }

  for (const [orgId, orgVisits] of byOrg) {
    try {
      const { data: org } = await admin
        .from("organizations")
        .select("id, name, booking_timezone, brand_color, logo_url, reply_to_email, public_contact_email")
        .eq("id", orgId)
        .maybeSingle();
      if (!org) continue;
      const today = localDateString(opts.nowMs, (org as any).booking_timezone || "America/Toronto");

      const due = orgVisits.filter((v) => {
        out.checked++;
        return isVisitJobDue({ today, dueMonth: v.due_month, lastCreatedOn: v.last_created_on, active: v.active }).due;
      });
      if (due.length === 0) continue;

      const { data: props } = await admin
        .from("properties")
        .select("id, address, building_key")
        .eq("organization_id", orgId);
      const propRows = (props ?? []) as { id: string; address: string; building_key: string | null }[];
      const options = buildBuildingOptions(propRows);
      // S863: what to buy before the visit, per building (empty when unknown).
      const buyBy = await loadBuyListsByBuilding(admin, orgId, propRows);

      const tradeIds = Array.from(new Set(due.map((v) => v.trade_contact_id).filter((x): x is string => !!x)));
      const tradeNames = new Map<string, string>();
      if (tradeIds.length > 0) {
        const { data: trades } = await admin
          .from("trade_contacts")
          .select("id, name")
          .in("id", tradeIds);
        for (const t of (trades ?? []) as { id: string; name: string | null }[]) {
          tradeNames.set(t.id, (t.name || "your trade").trim());
        }
      }

      let operatorFallback: string[] | null = null;

      for (const v of due) {
        const building = buildingLabelFor(options, v.building_key);
        const unitCount = propRows.filter((p) => p.building_key === v.building_key).length;
        const title = visitJobTitle(v.label, v.due_month);
        const buyText = buyListForJob(buyBy.get(v.building_key)?.lines ?? []);
        const description = [
          visitJobDescription({ label: v.label, buildingLabel: building, unitCount, notes: v.notes }),
          buyText,
        ]
          .filter(Boolean)
          .join("\n\n");

        if (opts.dry) {
          out.opened++;
          out.details.push({ org: orgId, tier: "service_visits", dry: true, visit: v.id, title, building });
          continue;
        }

        const { data: wo, error: woErr } = await admin
          .from("work_orders")
          .insert({
            organization_id: orgId,
            property_id: null,
            building_key: v.building_key,
            tenancy_id: null,
            trade_contact_id: v.trade_contact_id,
            title,
            description,
            category: v.category || "hvac",
            priority: "normal",
            status: v.trade_contact_id ? "assigned" : "open",
          })
          .select("id")
          .single();
        if (woErr || !wo) {
          out.errors++;
          out.details.push({ org: orgId, tier: "service_visits", visit: v.id, error: woErr?.message ?? "insert_failed" });
          continue;
        }

        // Stamp only if nobody else stamped this season since we read the row.
        let stamp = admin
          .from("service_visits")
          .update({ last_created_on: today, last_work_order_id: wo.id, updated_at: new Date(opts.nowMs).toISOString() })
          .eq("id", v.id);
        stamp = v.last_created_on ? stamp.eq("last_created_on", v.last_created_on) : stamp.is("last_created_on", null);
        const { data: stamped } = await stamp.select("id");
        if (!stamped || stamped.length === 0) {
          // Another run got here first: drop our duplicate job.
          await admin.from("work_orders").delete().eq("id", wo.id);
          out.details.push({ org: orgId, tier: "service_visits", visit: v.id, raced: true });
          continue;
        }

        if (operatorFallback === null) {
          const { data: memberRows } = await admin
            .from("memberships")
            .select("user_id, role")
            .eq("organization_id", orgId);
          const members: NotifyMember[] = [];
          for (const m of (memberRows ?? []) as { user_id: string; role: string }[]) {
            const { data: u } = await getUserByIdCached(admin, m.user_id);
            members.push({ role: m.role, email: u?.user?.email ?? null });
          }
          operatorFallback = resolveLeadNotifyEmails(members, [
            (org as any).reply_to_email,
            (org as any).public_contact_email,
          ]);
        }

        const jobUrl = `${opts.appUrl}/dashboard/maintenance#wo-${wo.id}`;
        await sendOrgNotification({
          client: admin,
          org: {
            id: orgId,
            name: (org as any).name,
            brand_color: (org as any).brand_color,
            logo_url: (org as any).logo_url,
            reply_to_email: (org as any).reply_to_email,
          },
          eventKey: SERVICE_VISIT_EVENT_KEY,
          vars: {
            org_name: (org as any).name ?? "",
            property_address: building,
            visit_label: v.label.trim(),
            building,
            trade_name: v.trade_contact_id ? tradeNames.get(v.trade_contact_id) ?? "your trade" : "your trade",
            due_month: MONTH_NAMES[v.due_month - 1],
            job_url: jobUrl,
          },
          operatorFallback,
          action: { label: "Open the job", url: jobUrl },
        });

        out.opened++;
        out.details.push({ org: orgId, tier: "service_visits", visit: v.id, work_order: wo.id, building });
      }
    } catch (err) {
      out.errors++;
      out.details.push({ org: orgId, tier: "service_visits", error: err instanceof Error ? err.message : "unknown" });
    }
  }
  return out;
}
