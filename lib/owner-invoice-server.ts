// S854: loads one month of the owner invoice (lib/owner-invoice.ts) for an
// account. Reads only; RLS scopes every query to the caller's org.
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildOwnerInvoice, type OwnerInvoice } from "@/lib/owner-invoice";

/** "2026-12" style month -> its first day and the next month's first day. */
export function monthEdges(month: string): { monthStart: string; monthEnd: string } {
  const [y, m] = month.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  return { monthStart: start.toISOString().slice(0, 10), monthEnd: end.toISOString().slice(0, 10) };
}

/** Today's month and last month in Toronto, as "YYYY-MM". */
export function invoiceMonths(now = new Date()): { thisMonth: string; lastMonth: string } {
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  const [y, m] = today.split("-").map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return { thisMonth: `${y}-${String(m).padStart(2, "0")}`, lastMonth: prev };
}

export async function loadOwnerInvoice(
  supabase: SupabaseClient,
  orgId: string,
  month: string,
  onlyBuilding: string | null,
): Promise<OwnerInvoice> {
  const { monthStart, monthEnd } = monthEdges(month);
  const [rowsRes, propsRes, tenRes, jobsRes] = await Promise.all([
    supabase.from("repair_coverage").select("*").eq("organization_id", orgId),
    supabase.from("properties").select("id, address, building_key").eq("organization_id", orgId).is("archived_at", null),
    supabase
      .from("tenancies")
      .select("property_id, rent_cents, start_date, end_date, move_out_date, status")
      .eq("organization_id", orgId),
    supabase
      .from("work_orders")
      .select("id, title, property_id, building_key, category, status, cost_cents, completed_on, after_hours")
      .eq("organization_id", orgId)
      .eq("status", "completed")
      .gte("completed_on", monthStart)
      .lt("completed_on", monthEnd),
  ]);
  type P = { id: string; address: string | null; building_key: string | null };
  type T = {
    property_id: string | null;
    rent_cents: number | null;
    start_date: string | null;
    end_date: string | null;
    move_out_date: string | null;
    status: string | null;
  };
  type J = {
    id: string;
    title: string | null;
    property_id: string | null;
    building_key: string | null;
    category: string | null;
    status: string | null;
    cost_cents: number | null;
    completed_on: string | null;
    after_hours: boolean | null;
  };
  return buildOwnerInvoice({
    monthStart,
    monthEnd,
    onlyBuilding,
    coverageRows: (rowsRes.data ?? []) as { building_key: string | null }[],
    units: ((propsRes.data ?? []) as P[]).map((p) => ({ id: p.id, address: p.address, buildingKey: p.building_key })),
    tenancies: ((tenRes.data ?? []) as T[]).map((t) => ({
      propertyId: t.property_id,
      rentCents: t.rent_cents,
      startDate: t.start_date,
      endDate: t.end_date,
      moveOutDate: t.move_out_date,
      status: t.status,
    })),
    jobs: ((jobsRes.data ?? []) as J[]).map((j) => ({
      id: j.id,
      title: (j.title ?? "").trim() || "Repair",
      propertyId: j.property_id,
      buildingKey: j.building_key,
      category: j.category,
      status: j.status,
      costCents: j.cost_cents,
      completedOn: j.completed_on,
      afterHours: j.after_hours === true,
    })),
  });
}
