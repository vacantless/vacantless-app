// S882a: one loader for the Ontario clock's leases, shared by the Dates page
// and the open-matters list (lib/matters-server.ts), so the two cannot read
// the leases differently. Reads through the caller's client (RLS).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClockTenancy } from "./ontario-clock";

const TENANCY_COLUMNS = [
  "id",
  "status",
  "start_date",
  "end_date",
  "rent_cents",
  "deposit_cents",
  "last_rent_increase_date",
  "n1_effective_date",
  "n1_served_at",
  "property:properties(address,rent_control_exempt)",
  "tenants(name,is_primary)",
  "tenancy_insurance(expiry_date)",
].join(",");

type Row = {
  id: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  rent_cents: number | null;
  deposit_cents: number | null;
  last_rent_increase_date: string | null;
  n1_effective_date: string | null;
  n1_served_at: string | null;
  property: { address: string | null; rent_control_exempt: boolean | null } | null;
  tenants: { name: string | null; is_primary: boolean }[] | null;
  tenancy_insurance: { expiry_date: string | null }[] | null;
};

/** Every active lease of the account, in the shape the clock reads. */
export async function loadClockTenancies(supabase: SupabaseClient, orgId: string): Promise<ClockTenancy[]> {
  return (await loadClockTenanciesChecked(supabase, orgId)).tenancies;
}

/** The same read, saying whether it failed, for callers that must not mistake a failed read for "no leases". */
export async function loadClockTenanciesChecked(supabase: SupabaseClient, orgId: string): Promise<{ tenancies: ClockTenancy[]; failed: boolean }> {
  const { data, error } = await supabase.from("tenancies").select(TENANCY_COLUMNS).eq("organization_id", orgId).eq("status", "active").limit(5000);
  const rows = (data ?? []) as unknown as Row[];
  return { failed: !!error, tenancies: mapRows(rows) };
}

function mapRows(rows: Row[]): ClockTenancy[] {
  return rows.map((r) => ({
    id: r.id,
    address: r.property?.address ?? null,
    tenantNames: (r.tenants ?? [])
      .slice()
      .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
      .map((x) => (x.name ?? "").trim())
      .filter(Boolean),
    status: r.status,
    startDate: r.start_date,
    endDate: r.end_date,
    rentCents: r.rent_cents,
    depositCents: r.deposit_cents,
    lastIncreaseDate: r.last_rent_increase_date,
    exempt: r.property?.rent_control_exempt === true,
    n1ServedFor: r.n1_served_at ? r.n1_effective_date : null,
    insuranceExpiry:
      (r.tenancy_insurance ?? [])
        .map((i) => i.expiry_date)
        .filter((d): d is string => !!d)
        .sort()
        .pop() ?? null,
  }));
}

/** "12 Elm St · Ava Lee" for a lease in the clock. */
export function clockLeaseLabel(t: Pick<ClockTenancy, "address" | "tenantNames"> | undefined): string {
  return [t?.address, t?.tenantNames.join(" & ")].filter(Boolean).join(" · ") || "Lease";
}
