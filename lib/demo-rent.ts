// ============================================================================
// Demo rent (S883d). The demo account (Lakeview Rentals, lib/demo-account.ts)
// shows three made-up leases on Who paid and What's open. Rent rows are real
// rows, so on the 1st of each month the demo would read "nobody paid".
//
// This works out, for any day, the made-up payments the demo account is
// missing so that it always tells the same story:
//   - last month: all three paid in full
//   - this month: one paid in full, one part paid, one not paid
// It only ever ADDS what is missing, so running it twice adds nothing the
// second time. It is pure: lib/demo-rent-server.ts reads and writes.
// Only the demo account's own three leases are named here. Never any other.
// ============================================================================

export type DemoRentLease = {
  tenancyId: string;
  /** Monthly rent in cents. */
  rentCents: number;
  /** What the demo shows as received for the current month, in cents. */
  thisMonthCents: number;
};

/** The three made-up leases seeded on 2026-12-22 (claude/SPRINT-S883.md). */
export const DEMO_RENT_LEASES: readonly DemoRentLease[] = [
  { tenancyId: "acd7e03b-c64c-4ae6-bcb3-afa2ad0d3f06", rentCents: 140000, thisMonthCents: 140000 },
  { tenancyId: "bfed78dd-aa38-4434-9f49-d93b3200ca43", rentCents: 145000, thisMonthCents: 100000 },
  { tenancyId: "b1e18791-889c-4926-8985-dbd46e3154cb", rentCents: 145000, thisMonthCents: 0 },
];

/** The first month the story covers. Nothing earlier is ever written. */
export const DEMO_RENT_FIRST_MONTH = "2026-11-01";

export type DemoRentExisting = { tenancy_id: string; period_month: string | null; amount_cents: number };

export type DemoRentRow = {
  /** "this" = this month's payment, "catchup" = the rest of last month. One row per lease, month and slot, ever. */
  slot: "this" | "catchup";
  tenancy_id: string;
  amount_cents: number;
  period_month: string;
  paid_on: string;
};

function monthStart(isoDate: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? `${isoDate.slice(0, 7)}-01` : null;
}

function previousMonth(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
}

/** The two months the rule judges for a Toronto date: [last month, this month]. Null for a date it cannot read. */
export function demoRentMonths(today: string): { lastMonth: string; thisMonth: string } | null {
  const thisMonth = monthStart(today);
  return thisMonth ? { lastMonth: previousMonth(thisMonth), thisMonth } : null;
}

/**
 * The payments to add today. `today` is the Toronto date (YYYY-MM-DD);
 * `existing` is every rent payment already on the three leases for this month
 * and last month. Returns nothing for a date it cannot read.
 */
export function demoRentTopUps(
  today: string,
  existing: readonly DemoRentExisting[],
  leases: readonly DemoRentLease[] = DEMO_RENT_LEASES,
): DemoRentRow[] {
  const thisMonth = monthStart(today);
  if (!thisMonth) return [];
  const lastMonth = previousMonth(thisMonth);
  const got = (tenancyId: string, month: string) =>
    existing
      .filter((p) => p.tenancy_id === tenancyId && (p.period_month ?? "").slice(0, 10) === month)
      .reduce((sum, p) => sum + (Number.isFinite(p.amount_cents) ? p.amount_cents : 0), 0);

  const rows: DemoRentRow[] = [];
  for (const lease of leases) {
    if (lastMonth >= DEMO_RENT_FIRST_MONTH) {
      const need = lease.rentCents - got(lease.tenancyId, lastMonth);
      // Last month's catch-up reads as paid late in that month, never in the future.
      if (need > 0) rows.push({ slot: "catchup", tenancy_id: lease.tenancyId, amount_cents: need, period_month: lastMonth, paid_on: `${lastMonth.slice(0, 7)}-20` });
    }
    if (thisMonth >= DEMO_RENT_FIRST_MONTH) {
      const need = lease.thisMonthCents - got(lease.tenancyId, thisMonth);
      if (need > 0) rows.push({ slot: "this", tenancy_id: lease.tenancyId, amount_cents: need, period_month: thisMonth, paid_on: thisMonth });
    }
  }
  return rows;
}
