// S854 monthly owner invoice. Run: npx tsx scripts/test-s854-owner-invoice.ts
import { readFileSync } from "node:fs";
import { buildOwnerInvoice, jobForCategory, rentedInMonth, rotessaAmount, type InvoiceJob, type InvoiceTenancy } from "@/lib/owner-invoice";
import { defaultCoverage } from "@/lib/repair-coverage";
import { invoiceMonths, monthEdges } from "@/lib/owner-invoice-server";
let p = 0, f = 0;
function ok(n: string, c: boolean, g?: unknown) { if (c) p++; else { f++; console.log("FAIL", n, JSON.stringify(g ?? "")); } }

const DEC = { monthStart: "2026-12-01", monthEnd: "2027-01-01" };
const managed = (key: string | null, feePct: number | null, afterHours: number | null) => {
  const c = defaultCoverage(true);
  return { ...c, building_key: key, management_fee_pct: feePct, after_hours_fee_cents: afterHours, jobs: c.jobs };
};
const units = [
  { id: "s1", address: "18 Shorncliffe Ave, Unit 1, Toronto", buildingKey: "18 shorncliffe ave" },
  { id: "s2", address: "18 Shorncliffe Ave, Unit 2, Toronto", buildingKey: "18 shorncliffe ave" },
  { id: "g1", address: "50 Glenrose Ave, Unit 1, Toronto", buildingKey: "50 glenrose ave" },
  { id: "g2", address: "50 Glenrose Ave, Unit 4, Toronto", buildingKey: "50 glenrose ave" },
];
const ten = (propertyId: string, rentCents: number, extra: Partial<InvoiceTenancy> = {}): InvoiceTenancy => ({
  propertyId, rentCents, startDate: "2025-01-01", endDate: null, moveOutDate: null, status: "active", ...extra,
});
const job = (id: string, propertyId: string, category: string, costCents: number | null, extra: Partial<InvoiceJob> = {}): InvoiceJob => ({
  id, title: `Job ${id}`, propertyId, buildingKey: null, category, status: "completed", costCents, completedOn: "2026-12-10", afterHours: false, ...extra,
});

// rentedInMonth
ok("active tenancy rented", rentedInMonth(ten("s1", 250000), DEC.monthStart, DEC.monthEnd));
ok("starts after month: not rented", !rentedInMonth(ten("s1", 250000, { startDate: "2027-01-01" }), DEC.monthStart, DEC.monthEnd));
ok("starts on last day: rented", rentedInMonth(ten("s1", 250000, { startDate: "2026-12-31", status: "upcoming" }), DEC.monthStart, DEC.monthEnd));
ok("moved out before month: not rented", !rentedInMonth(ten("s1", 250000, { moveOutDate: "2026-11-30", status: "ended" }), DEC.monthStart, DEC.monthEnd));
ok("moved out mid month: rented", rentedInMonth(ten("s1", 250000, { moveOutDate: "2026-12-15", status: "ended" }), DEC.monthStart, DEC.monthEnd));
ok("lease end passed but still active: rented (month to month)", rentedInMonth(ten("s1", 250000, { endDate: "2026-06-30" }), DEC.monthStart, DEC.monthEnd));
ok("ended with no date: not rented", !rentedInMonth(ten("s1", 250000, { status: "ended" }), DEC.monthStart, DEC.monthEnd));
ok("no rent: not counted", !rentedInMonth(ten("s1", 0), DEC.monthStart, DEC.monthEnd));

// Category mapping
ok("plumbing -> water", jobForCategory("plumbing") === "water");
ok("doors_locks -> locks", jobForCategory("doors_locks") === "locks");
ok("unknown -> routine", jobForCategory("zzz") === "routine" && jobForCategory(null) === "routine");

// The Abbas shape: two buildings, 6% and 7%, $75 after hours, 10% coordination.
const inv = buildOwnerInvoice({
  ...DEC,
  units,
  coverageRows: [managed("18 shorncliffe ave", 6, 7500), managed("50 glenrose ave", 7, 7500)],
  tenancies: [ten("s1", 260000), ten("s2", 240000), ten("g1", 220000)], // g2 vacant
  jobs: [
    job("a", "s1", "plumbing", 40000),                                    // 10% = $40
    job("b", "g1", "doors_locks", 25000, { afterHours: true }),           // 10% = $25 + $75
    job("c", "g1", "general", 10000, { completedOn: "2026-11-30" }),      // last month: out
    job("d", "s2", "general", 10000, { status: "in_progress" }),          // not finished: out
  ],
});
const shorn = inv.buildings.find((b) => b.buildingKey === "18 shorncliffe ave")!;
const glen = inv.buildings.find((b) => b.buildingKey === "50 glenrose ave")!;
ok("two buildings", inv.buildings.length === 2, inv.buildings.map((b) => b.label));
ok("labels are the street", shorn.label === "18 Shorncliffe Ave" && glen.label === "50 Glenrose Ave", [shorn.label, glen.label]);
ok("Shorncliffe fee 6% of $5,000 = $300", shorn.lines.find((l) => l.kind === "fee")?.cents === 30000, shorn.lines);
ok("Glenrose fee 7% of $2,200 only (vacant unit no fee) = $154", glen.lines.find((l) => l.kind === "fee")?.cents === 15400, glen.lines);
ok("Glenrose rented units 1 of 2", glen.rentedUnits === 1 && glen.units === 2);
ok("Shorncliffe coordination $40", shorn.lines.find((l) => l.kind === "coordination")?.cents === 4000);
ok("Glenrose coordination $25 and after-hours $75", glen.lines.find((l) => l.kind === "coordination")?.cents === 2500 && glen.lines.find((l) => l.kind === "after_hours")?.cents === 7500, glen.lines);
ok("last month and unfinished jobs left out", !inv.buildings.some((b) => b.lines.some((l) => /Job (c|d)/.test(l.label))));
ok("trade invoices listed, not in total", shorn.tradeCents === 40000 && glen.tradeCents === 25000);
ok("total = 300 + 40 + 154 + 25 + 75 = $594", inv.totalCents === 59400, inv.totalCents);
ok("basis words", shorn.lines[0].basis === "$5,000 rent from 2 rented units x 6%", shorn.lines[0].basis);
ok("no warnings", inv.warnings.length === 0, inv.warnings);
ok("Rotessa amount", rotessaAmount(59400) === "594.00" && rotessaAmount(-5) === "0.00");

// Account row only, a self-managed building is left out, fee not set warns.
const inv2 = buildOwnerInvoice({
  ...DEC,
  units,
  coverageRows: [managed(null, null, null), { ...defaultCoverage(false), building_key: "50 glenrose ave" }],
  tenancies: [ten("s1", 100000), ten("g1", 100000)],
  jobs: [job("e", "s1", "plumbing", 0), job("f", "s1", "general", 5000, { afterHours: true })],
});
ok("self-managed building skipped", inv2.buildings.length === 1 && inv2.buildings[0].buildingKey === "18 shorncliffe ave");
ok("fee % unset warns, no fee line", inv2.buildings[0].lines.every((l) => l.kind !== "fee") && inv2.warnings.some((w) => w.includes("Management fee % is not set")), inv2.warnings);
ok("zero-cost job warns", inv2.warnings.some((w) => w.includes("no cost")));
ok("after-hours with no fee set warns", inv2.warnings.some((w) => w.includes("no after-hours fee")));
ok("coordination still counted on $50 job", inv2.buildings[0].lines.some((l) => l.kind === "coordination" && l.cents === 500));

// Tenant-paid and in-fee jobs add nothing.
const cov = managed("18 shorncliffe ave", 6, 7500);
cov.jobs = cov.jobs.map((j) => (j.job === "water" ? { ...j, payer: "tenant" as const, billing: "at_cost" as const } : j));
const inv3 = buildOwnerInvoice({ ...DEC, units, coverageRows: [cov], tenancies: [], jobs: [job("g", "s1", "plumbing", 30000)], onlyBuilding: "18 shorncliffe ave" });
ok("tenant-paid job: no coordination, no trade total", inv3.buildings[0].lines.length === 0 && inv3.buildings[0].tradeCents === 0 && inv3.totalCents === 0, inv3.buildings[0]);

// A job on the building itself (no unit).
const inv4 = buildOwnerInvoice({ ...DEC, units, coverageRows: [managed("50 glenrose ave", 7, null)], tenancies: [], jobs: [job("h", "", "landscaping", 20000, { propertyId: null, buildingKey: "50 glenrose ave" })] });
ok("building-level job counted", inv4.buildings[0]?.lines.some((l) => l.cents === 2000), inv4.buildings);

// Months
ok("monthEdges", JSON.stringify(monthEdges("2026-12")) === JSON.stringify({ monthStart: "2026-12-01", monthEnd: "2027-01-01" }));
const m = invoiceMonths(new Date("2027-01-03T12:00:00Z"));
ok("invoiceMonths across the year", m.thisMonth === "2027-01" && m.lastMonth === "2026-12", m);
ok("invoiceMonths uses Toronto day", invoiceMonths(new Date("2027-02-01T03:00:00Z")).thisMonth === "2027-01");

// Wiring
const actions = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
ok("actions save after_hours on create and update", (actions.match(/after_hours: formData\.get\("after_hours"\) === "on"/g) ?? []).length === 2);
const page = readFileSync("app/dashboard/maintenance/page.tsx", "utf8");
ok("job forms have the after-hours tick", (page.match(/name="after_hours"/g) ?? []).length === 2 && page.includes("cost_cents, after_hours,"));
const who = readFileSync("app/dashboard/maintenance/who-handles-what/page.tsx", "utf8");
ok("Who handles what shows the invoice", who.includes("loadOwnerInvoice") && who.includes("rotessaAmount"));
const mig = readFileSync("supabase/migrations/0341_work_order_after_hours.sql", "utf8");
ok("migration adds after_hours", /add column if not exists after_hours boolean not null default false/.test(mig));

console.log(`${p} passed, ${f} failed`);
if (f) process.exit(1);
