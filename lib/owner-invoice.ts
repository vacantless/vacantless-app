// S854: the monthly owner invoice ("Who handles what" part 2). Noam 2026-11-30:
// can the repairs' 10% and the extras be worked out easily? This adds up, for
// one month, what a manager bills the owner:
//   management fee   gross monthly rent of every rented unit x the building's %
//                    (no fee on a vacant unit)
//   coordination     the coordination % on each finished job billed "Cost +"
//                    and paid by the owner
//   after-hours      the after-hours fee on each finished job ticked after-hours
// Trades bill the owner directly, so their invoices are listed for reference
// and never added to the total. Pure: no Supabase or Next imports. Tested in
// scripts/test-s854-owner-invoice.ts.
import type { WorkOrderCategory } from "@/lib/work-orders";
import { coverageFromRow, pickCoverageRow, type Coverage, type JobKey } from "@/lib/repair-coverage";

/** Which "Who handles what" job a repair category is billed under. */
export const CATEGORY_JOB: Record<WorkOrderCategory, JobKey> = {
  plumbing: "water",
  electrical: "power",
  hvac: "heat",
  appliance: "appliances",
  structural: "routine",
  pest: "pests",
  landscaping: "outdoor",
  cleaning: "routine",
  general: "routine",
  doors_locks: "locks",
  parking: "outdoor",
};

export function jobForCategory(category: string | null | undefined): JobKey {
  return (CATEGORY_JOB as Record<string, JobKey>)[String(category ?? "")] ?? "routine";
}

export type InvoiceUnit = { id: string; address: string | null; buildingKey: string | null };
export type InvoiceTenancy = {
  propertyId: string | null;
  rentCents: number | null;
  startDate: string | null;
  endDate: string | null;
  moveOutDate: string | null;
  status: string | null;
};
export type InvoiceJob = {
  id: string;
  title: string;
  propertyId: string | null;
  buildingKey: string | null;
  category: string | null;
  status: string | null;
  costCents: number | null;
  completedOn: string | null;
  afterHours: boolean;
};
export type CoverageRowLite = { building_key: string | null } & Record<string, unknown>;

export type InvoiceLine = {
  kind: "fee" | "coordination" | "after_hours";
  label: string;
  /** What the line is worked out from, in words: "$12,900 rent x 6%". */
  basis: string;
  cents: number;
};
export type InvoiceBuilding = {
  buildingKey: string | null;
  label: string;
  feePct: number | null;
  rentCents: number;
  rentedUnits: number;
  units: number;
  lines: InvoiceLine[];
  /** Trade invoices the owner pays directly: listed, never in the total. */
  tradeCents: number;
  subtotalCents: number;
};
export type OwnerInvoice = {
  monthStart: string;
  buildings: InvoiceBuilding[];
  totalCents: number;
  /** Plain words for anything that kept a number out: "Fee % not set for ...". */
  warnings: string[];
};

const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")}%`;

/** Last day of the month that starts at monthStart (monthEnd is exclusive). */
function lastDay(monthEnd: string): string {
  const d = new Date(`${monthEnd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Was the unit rented in the month? A tenancy counts when it started on or
 * before the month's last day and had not ended before the month began. The
 * end is the move-out date, or the lease end only once the tenancy is ended
 * (an Ontario lease rolls month to month, so a lease end alone is not leaving).
 */
export function rentedInMonth(t: InvoiceTenancy, monthStart: string, monthEnd: string): boolean {
  if (!t.rentCents || t.rentCents <= 0) return false;
  const last = lastDay(monthEnd);
  if (t.startDate && t.startDate > last) return false;
  if (!t.startDate && t.status !== "active") return false;
  const end = t.moveOutDate ?? (t.status === "ended" ? t.endDate : null);
  if (end && end < monthStart) return false;
  if (!end && t.status === "ended") return false;
  return true;
}

function buildingName(units: InvoiceUnit[]): string {
  const a = units.find((u) => u.address)?.address ?? "";
  const street = a.split(",")[0]?.replace(/\s*(unit|suite|apt\.?|#)\s*\S+$/i, "").trim();
  return street || "Rentals";
}

export function buildOwnerInvoice(input: {
  monthStart: string;
  monthEnd: string;
  units: readonly InvoiceUnit[];
  tenancies: readonly InvoiceTenancy[];
  jobs: readonly InvoiceJob[];
  coverageRows: readonly CoverageRowLite[];
  /** Only this building (a building_key), or null for every building. */
  onlyBuilding?: string | null;
}): OwnerInvoice {
  const { monthStart, monthEnd } = input;
  const rows = [...input.coverageRows];
  const coverageFor = (key: string | null): Coverage | null => {
    const r = pickCoverageRow(rows, key);
    return r ? coverageFromRow(r) : null;
  };

  // Group units by building; a unit with no building key is its own building.
  const groups = new Map<string, { key: string | null; units: InvoiceUnit[] }>();
  for (const u of input.units) {
    const g = u.buildingKey ?? `unit:${u.id}`;
    if (!groups.has(g)) groups.set(g, { key: u.buildingKey, units: [] });
    groups.get(g)!.units.push(u);
  }
  const unitGroup = new Map<string, string>();
  for (const [g, v] of groups) for (const u of v.units) unitGroup.set(u.id, g);

  const warnings: string[] = [];
  const buildings: InvoiceBuilding[] = [];
  const last = lastDay(monthEnd);

  for (const [g, { key, units }] of groups) {
    if (input.onlyBuilding && key !== input.onlyBuilding) continue;
    const c = coverageFor(key);
    if (!c || !c.managed_for_owner) continue;
    const label = buildingName(units);
    const ids = new Set(units.map((u) => u.id));

    // Management fee on gross rent of rented units.
    let rentCents = 0;
    const rented = new Set<string>();
    for (const t of input.tenancies) {
      if (!t.propertyId || !ids.has(t.propertyId)) continue;
      if (!rentedInMonth(t, monthStart, monthEnd)) continue;
      rentCents += t.rentCents ?? 0;
      rented.add(t.propertyId);
    }
    const lines: InvoiceLine[] = [];
    if (c.management_fee_pct === null) {
      warnings.push(`Management fee % is not set for ${label}, so no fee is counted there.`);
    } else if (rentCents > 0) {
      lines.push({
        kind: "fee",
        label: "Management fee",
        basis: `${dollars(rentCents)} rent from ${rented.size} rented unit${rented.size === 1 ? "" : "s"} x ${pct(c.management_fee_pct)}`,
        cents: Math.round((rentCents * c.management_fee_pct) / 100),
      });
    }

    // Jobs finished in the month, on a unit in this building or on the building itself.
    let tradeCents = 0;
    for (const j of input.jobs) {
      const inBuilding = (j.propertyId && unitGroup.get(j.propertyId) === g) || (key && j.buildingKey === key);
      if (!inBuilding) continue;
      if (j.status !== "completed" || !j.completedOn) continue;
      if (j.completedOn < monthStart || j.completedOn > last) continue;
      const row = c.jobs.find((x) => x.job === jobForCategory(j.category));
      const cost = j.costCents ?? 0;
      if (row?.payer === "owner" && cost > 0) tradeCents += cost;
      if (row?.payer === "owner" && row.billing === "cost_plus") {
        if (cost > 0) {
          lines.push({
            kind: "coordination",
            label: `Coordination: ${j.title}`,
            basis: `${dollars(cost)} invoice x ${pct(c.coordination_pct)}`,
            cents: Math.round((cost * c.coordination_pct) / 100),
          });
        } else {
          warnings.push(`"${j.title}" at ${label} is finished with no cost, so its coordination fee is $0.`);
        }
      }
      if (j.afterHours) {
        if (c.after_hours_fee_cents === null) {
          warnings.push(`"${j.title}" is ticked after-hours but ${label} has no after-hours fee set.`);
        } else {
          lines.push({
            kind: "after_hours",
            label: `After-hours call-out: ${j.title}`,
            basis: `outside ${c.business_hours}`,
            cents: c.after_hours_fee_cents,
          });
        }
      }
    }

    const subtotalCents = lines.reduce((s, l) => s + l.cents, 0);
    buildings.push({
      buildingKey: key,
      label,
      feePct: c.management_fee_pct,
      rentCents,
      rentedUnits: rented.size,
      units: units.length,
      lines,
      tradeCents,
      subtotalCents,
    });
  }

  buildings.sort((a, b) => a.label.localeCompare(b.label));
  return {
    monthStart,
    buildings,
    totalCents: buildings.reduce((s, b) => s + b.subtotalCents, 0),
    warnings,
  };
}

/** The total as typed into Rotessa: "1234.56". */
export function rotessaAmount(cents: number): string {
  return (Math.max(0, cents) / 100).toFixed(2);
}
