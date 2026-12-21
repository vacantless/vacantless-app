// S878h: the Ontario clock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildClock, clockForTenancy, type ClockTenancy } from "../lib/ontario-clock";

const g = (y: number) => ({ 2025: 2.5, 2026: 2.1, 2027: 1.9 } as Record<number, number>)[y] ?? null;
const base: ClockTenancy = {
  id: "t1",
  address: "12 Elm St",
  tenantNames: ["Ava Lee"],
  status: "active",
  startDate: "2024-04-01",
  endDate: null,
  rentCents: 200000,
  depositCents: 200000,
  lastIncreaseDate: "2026-04-01",
  exempt: false,
  n1ServedFor: null,
  insuranceExpiry: "2027-02-15",
};
const today = "2026-12-19";

const c = clockForTenancy(base, today, g);
const kinds = c.dates.map((d) => d.kind);
assert.ok(kinds.includes("n1_serve"));
const serve = c.dates.find((d) => d.kind === "n1_serve")!;
assert.equal(serve.date, "2027-01-01", "serve 90 days before 2027-04-01");
assert.equal(serve.late, false);
assert.match(serve.detail, /\$2,038\.00/, "1.9% on $2,000");
assert.equal(c.dates.find((d) => d.kind === "increase_starts")!.date, "2027-04-01");
const dep = c.dates.find((d) => d.kind === "deposit_interest")!;
assert.equal(dep.date, "2027-04-01", "next anniversary");
assert.match(dep.detail, /\$38\.00, 1\.9% of \$2,000\.00/);
assert.equal(c.dates.find((d) => d.kind === "insurance_expires")!.days, 58);
assert.deepEqual(c.gaps, []);

// N1 already served for that date: no serve line, start line says served.
const served = clockForTenancy({ ...base, n1ServedFor: "2027-04-01" }, today, g);
assert.ok(!served.dates.some((d) => d.kind === "n1_serve"));
assert.match(served.dates.find((d) => d.kind === "increase_starts")!.title, /begins, N1 served/);

// Overdue increase: serve now, late.
const late = clockForTenancy({ ...base, lastIncreaseDate: "2025-01-01" }, today, g);
const lateServe = late.dates.find((d) => d.kind === "n1_serve")!;
assert.equal(lateServe.late, true);
assert.equal(lateServe.date, today);

// Gaps.
const bare = clockForTenancy({ ...base, lastIncreaseDate: null, depositCents: null, insuranceExpiry: null, startDate: "2022-01-01" }, today, g);
assert.deepEqual(bare.gaps.map((x) => x.gap).sort(), ["deposit", "insurance", "last_increase"]);
// S881b: an old lease with no last increase date gets no "serve now" line.
assert.ok(!bare.dates.some((d) => d.kind === "n1_serve" || d.kind === "increase_starts"), "no N1 date off an unknown base");
const ask = bare.dates.find((d) => d.kind === "increase_needs_date")!;
assert.equal(ask.late, false);
assert.match(ask.detail, /void/);
assert.equal(bare.gaps.filter((x) => x.gap === "last_increase").length, 1, "the gap is listed once");
const fresh = clockForTenancy({ ...base, lastIncreaseDate: null, startDate: "2026-06-01" }, today, g);
assert.ok(!fresh.gaps.some((x) => x.gap === "last_increase"), "under a year: no increase yet is normal");

// Fixed term ending; ended leases ignored.
assert.ok(clockForTenancy({ ...base, endDate: "2027-01-31" }, today, g).dates.some((d) => d.kind === "term_ends"));
assert.deepEqual(clockForTenancy({ ...base, status: "ended" }, today, g), { dates: [], gaps: [] });

// Account view: horizon and order (late first).
const all = buildClock([base, { ...base, id: "t2", lastIncreaseDate: "2025-01-01" }], today, g, 30);
assert.equal(all.dates[0].tenancyId, "t2");
assert.equal(all.dates[0].late, true);
assert.ok(all.dates.every((d) => d.late || d.days <= 30));
assert.ok(!all.dates.some((d) => d.kind === "insurance_expires"), "58 days is outside 30");

// S882a: the lease query moved to a loader shared with the open-matters list.
const page = readFileSync("app/dashboard/dates/page.tsx", "utf8");
assert.match(page, /loadClockTenancies\(supabase, org\.id\)/);
assert.match(readFileSync("lib/ontario-clock-server.ts", "utf8"), /\.eq\("organization_id", orgId\)/);
assert.match(readFileSync("app/dashboard/tenancies/page.tsx", "utf8"), /href="\/dashboard\/dates"/);
console.log("PASS test-s878h-ontario-clock");
