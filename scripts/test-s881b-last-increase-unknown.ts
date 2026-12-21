// S881b: no "serve the N1" off a move-in date when the last increase is unknown.
// Run: npx tsx scripts/test-s881b-last-increase-unknown.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lastIncreaseUnknown } from "../lib/rent-increase";
import { clockForTenancy, type ClockTenancy } from "../lib/ontario-clock";

const today = "2026-12-21";
// Over 12 months old, nothing on file: unknown.
assert.equal(lastIncreaseUnknown({ startDate: "2021-08-01", lastIncreaseDate: null }, today), true);
assert.equal(lastIncreaseUnknown({ startDate: "2025-12-20", lastIncreaseDate: null }, today), true);
// Exactly 12 months, or younger: no increase can have happened yet.
assert.equal(lastIncreaseUnknown({ startDate: "2025-12-21", lastIncreaseDate: null }, today), false);
assert.equal(lastIncreaseUnknown({ startDate: "2026-06-01", lastIncreaseDate: null }, today), false);
// A date on file settles it, however old the lease.
assert.equal(lastIncreaseUnknown({ startDate: "2015-01-01", lastIncreaseDate: "2026-05-01" }, today), false);
// "Never raised" is entered as the move-in date.
assert.equal(lastIncreaseUnknown({ startDate: "2021-08-01", lastIncreaseDate: "2021-08-01" }, today), false);
// Unreadable dates never block.
assert.equal(lastIncreaseUnknown({ startDate: null, lastIncreaseDate: null }, today), false);
assert.equal(lastIncreaseUnknown({ startDate: "soon", lastIncreaseDate: null }, today), false);

const g = (y: number) => ({ 2026: 2.1, 2027: 1.9 } as Record<number, number>)[y] ?? null;
const t: ClockTenancy = {
  id: "t1", address: "12 Elm St", tenantNames: ["Ava Lee"], status: "active",
  startDate: "2021-08-01", endDate: null, rentCents: 142400, depositCents: 139500,
  lastIncreaseDate: null, exempt: false, n1ServedFor: null, insuranceExpiry: "2027-06-01",
};
const c = clockForTenancy(t, today, g);
assert.deepEqual(c.dates.filter((d) => d.kind === "n1_serve" || d.kind === "increase_starts"), []);
assert.equal(c.dates.filter((d) => d.kind === "increase_needs_date").length, 1);
assert.ok(c.dates.some((d) => d.kind === "deposit_interest"), "the other dates still show");
// An exempt unit is held to the same 12 months.
assert.equal(clockForTenancy({ ...t, exempt: true }, today, g).dates.filter((d) => d.kind === "increase_needs_date").length, 1);
// Once the date is in, the N1 line comes back.
assert.ok(clockForTenancy({ ...t, lastIncreaseDate: "2026-05-01" }, today, g).dates.some((d) => d.kind === "increase_starts"));
// A lease under a year old is unchanged.
const young = clockForTenancy({ ...t, startDate: "2026-03-01" }, today, g);
assert.ok(young.dates.some((d) => d.kind === "increase_starts") && !young.dates.some((d) => d.kind === "increase_needs_date"));

for (const [file, why] of [
  ["app/api/cron/rent-increase/route.ts", "the reminder email"],
  ["app/api/cron/landlord-campaign/route.ts", "the campaign email"],
  ["app/dashboard/page.tsx", "the Today page"],
  ["app/dashboard/tenancies/[id]/page.tsx", "the lease page"],
] as const) {
  assert.match(readFileSync(file, "utf8"), /lastIncreaseUnknown\(\{ startDate: \w+\.start_date, lastIncreaseDate: \w+\.last_rent_increase_date \}, today(Ontario)?\)/, why);
}
assert.match(readFileSync("app/api/cron/rent-increase/route.ts", "utf8"), /skipped: "last_increase_unknown"/);
assert.match(readFileSync("app/dashboard/tenancies/actions.ts", "utf8"), /serve=lastincrease/, "the serve action refuses too");
// The rule is about when the increase starts, not when the N1 is served.
assert.match(c.dates.find((d) => d.kind === "increase_needs_date")!.detail, /increase that begins within 12 months of the last one is void/);

// S881j: an overdue lease that has been served does not say "serve now" again tomorrow.
const overdue = { ...t, lastIncreaseDate: "2025-01-01", n1ServedFor: "2027-03-21" };
const dayAfter = clockForTenancy(overdue, "2026-12-22", g);
assert.ok(!dayAfter.dates.some((d) => d.kind === "n1_serve"), "served yesterday for Mar 21: no second serve line");
assert.equal(dayAfter.dates.find((d) => d.kind === "increase_starts")!.date, "2027-03-21", "the start date is the served one");
// An N1 served for a date that has passed belongs to the last cycle.
assert.ok(clockForTenancy({ ...t, lastIncreaseDate: "2025-01-01", n1ServedFor: "2026-06-01" }, today, g).dates.some((d) => d.kind === "n1_serve"));
console.log("PASS test-s881b-last-increase-unknown");
