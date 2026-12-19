// S878g: deposit interest + the year-end pack.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { anniversaryIn, depositInterestFor } from "../lib/deposit-interest";
import { buildYearEndPack, defaultPackYear } from "../lib/year-end-pack";

const g = (y: number) => ({ 2025: 2.5, 2026: 2.1, 2027: 1.9 } as Record<number, number>)[y] ?? null;

assert.equal(anniversaryIn("2024-02-29", 2026), "2026-02-28");
assert.equal(anniversaryIn("2024-02-29", 2028), "2028-02-29");
assert.equal(anniversaryIn("2021-09-01", 2026), "2026-09-01");

// $2,000 deposit, rent now $2,100: 2.1% = $42, all kept to top up (gap $100).
assert.deepEqual(depositInterestFor({ tenancyId: "a", startDate: "2023-09-01", endDate: null, rentCents: 210000, depositCents: 200000 }, 2026, g), {
  kind: "due", tenancyId: "a", dueOn: "2026-09-01", percent: 2.1, depositCents: 200000, interestCents: 4200, topUpCents: 4200, payCents: 0,
});
// Gap $10: keep $10, pay $32.
const b = depositInterestFor({ tenancyId: "b", startDate: "2023-09-01", endDate: null, rentCents: 201000, depositCents: 200000 }, 2026, g);
assert.equal(b.kind === "due" && b.topUpCents, 1000);
assert.equal(b.kind === "due" && b.payCents, 3200);
// Rent unknown: all paid.
const c = depositInterestFor({ tenancyId: "c", startDate: "2023-09-01", endDate: null, rentCents: null, depositCents: 200000 }, 2026, g);
assert.equal(c.kind === "due" && c.payCents, 4200);
assert.equal(depositInterestFor({ tenancyId: "d", startDate: "2026-03-01", endDate: null, rentCents: 1, depositCents: 1 }, 2026, g).kind, "skip");
assert.deepEqual(depositInterestFor({ tenancyId: "e", startDate: "2020-12-01", endDate: "2026-06-30", rentCents: 1, depositCents: 100 }, 2026, g), {
  kind: "skip", tenancyId: "e", reason: "ended", dueOn: "2026-12-01",
});
assert.equal((depositInterestFor({ tenancyId: "f", startDate: "2020-01-01", endDate: null, rentCents: 1, depositCents: 100 }, 2028, g) as { reason: string }).reason, "guideline_unknown");
assert.equal((depositInterestFor({ tenancyId: "h", startDate: "2020-01-01", endDate: null, rentCents: 1, depositCents: null }, 2026, g) as { reason: string }).reason, "no_deposit");

assert.equal(defaultPackYear("2027-01-04"), 2026);
assert.equal(defaultPackYear("2027-03-31"), 2026);
assert.equal(defaultPackYear("2027-04-01"), 2027);

const pack = buildYearEndPack({
  year: 2026,
  generatedAtIso: "2027-01-04T15:00:00Z",
  landlord: { name: "Davis Rentals", phone: null, email: null, logoUrl: null, brandColor: null },
  tenancies: [
    { id: "t1", address: "12 Elm St", start_date: "2023-09-01", end_date: null, rent_cents: 210000, deposit_cents: 200000, tenantNames: ["Ava Lee"] },
    { id: "t2", address: "12 Elm St", start_date: "2025-05-01", end_date: null, rent_cents: 150000, deposit_cents: null, tenantNames: ["=cmd()"] },
    { id: "t3", address: "9 Oak", start_date: "2026-01-01", end_date: null, rent_cents: 100000, deposit_cents: null, tenantNames: [] },
  ],
  payments: [
    { tenancy_id: "t1", amount_cents: 210000, method: "e_transfer", paid_on: "2026-02-01", period_month: "2026-02-01", reference: null, note: null },
    { tenancy_id: "t1", amount_cents: 210000, method: "e_transfer", paid_on: "2026-01-01", period_month: "2026-01-01", reference: null, note: null },
    { tenancy_id: "t2", amount_cents: 150000, method: "cash", paid_on: "2026-03-01", period_month: null, reference: null, note: null },
    { tenancy_id: "t2", amount_cents: 150000, method: "cash", paid_on: "2025-12-01", period_month: null, reference: null, note: null },
  ],
  guideline: g,
  t776Csv: null,
});
const names = pack.entries.map((e) => e.name);
assert.equal(names[0], "README.txt");
assert.deepEqual(names.filter((n) => n.startsWith("rent-receipts/")), ["rent-receipts/12-elm-st-ava-lee.html", "rent-receipts/12-elm-st-cmd.html"]);
assert.equal(pack.receipts, 2, "t3 paid nothing in 2026: no receipt");
assert.equal(pack.rentCents, 570000, "the 2025 payment is not counted");
assert.ok(!names.includes("t776.csv"));
assert.match(String(pack.entries[0].data), /No T776 sheet/);
const dep = String(pack.entries.find((e) => e.name === "deposit-interest.csv")!.data);
assert.match(dep, /12 Elm St,Ava Lee,2026-09-01,2000\.00,2\.1,42\.00,42\.00,0\.00,/);
assert.equal(dep.trim().split("\r\n").length, 2, "leases with no deposit are left out");
const rent = String(pack.entries.find((e) => e.name === "rent-received.csv")!.data);
assert.match(rent, /'=cmd\(\)/, "formula-looking names are neutralised");
assert.ok(rent.indexOf("2026-01-01") < rent.indexOf("2026-02-01"));
const withBooks = buildYearEndPack({ ...{ year: 2026, generatedAtIso: "2027-01-04T15:00:00Z", landlord: { name: "X", phone: null, email: null, logoUrl: null, brandColor: null }, tenancies: [], payments: [], guideline: g }, t776Csv: "Line,Amount\r\n" });
assert.ok(withBooks.entries.some((e) => e.name === "t776.csv"));

const route = readFileSync("app/dashboard/money/year-end/route.ts", "utf8");
assert.match(route, /currentUserCan\("view_reports"\)/);
assert.match(route, /postLeaseRouteWalled/);
assert.match(readFileSync("app/dashboard/rent/page.tsx", "utf8"), /action="\/dashboard\/money\/year-end" method="get"/);
console.log("PASS test-s878g-year-end-pack");
