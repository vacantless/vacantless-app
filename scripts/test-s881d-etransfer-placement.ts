// S881d: a sure e-transfer lands in the month still owing, once.
// Run: npx tsx scripts/test-s881d-etransfer-placement.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decideAutopost, placeAutopost, type LedgerRow } from "../lib/etransfer-autopost";

const rent = 200000;
const row = (periodMonth: string, amountCents: number, paidOn: string, source = "etransfer"): LedgerRow => ({ periodMonth, amountCents, paidOn, source });

// Early in the month: this month.
assert.deepEqual(placeAutopost({ amountCents: rent, txnDate: "2027-01-02" }, rent, []), { post: true, periodMonth: "2027-01-01" });
// Late December, December part paid: it is late December rent, not January's.
assert.deepEqual(
  placeAutopost({ amountCents: 100000, txnDate: "2026-12-28" }, rent, [row("2026-12-01", 100000, "2026-12-02", "manual")]),
  { post: true, periodMonth: "2026-12-01" },
);
// Late December on a lease with history but nothing for December: December is owing.
assert.deepEqual(
  placeAutopost({ amountCents: rent, txnDate: "2026-12-28" }, rent, [row("2026-11-01", rent, "2026-11-01")]),
  { post: true, periodMonth: "2026-12-01" },
);
// A brand-new record (empty ledger): a late-month first payment is next month's rent.
assert.deepEqual(placeAutopost({ amountCents: rent, txnDate: "2026-12-30" }, rent, []), { post: true, periodMonth: "2027-01-01" });
// Two roommates each send half on the same day: both are recorded.
{
  const { autopostNote } = require("../lib/etransfer-autopost");
  const first = { ...row("2027-01-01", 100000, "2027-01-02"), note: autopostNote("Ava Lee") };
  assert.deepEqual(placeAutopost({ amountCents: 100000, txnDate: "2027-01-02", counterpartyName: "Sam Lee" }, rent, [first]), { post: true, periodMonth: "2027-01-01" });
  assert.deepEqual(placeAutopost({ amountCents: 100000, txnDate: "2027-01-02", counterpartyName: "Ava Lee" }, rent, [first]), { post: false, reason: "same_transfer_twice" });
}
// Late December with December paid in full: it is January's rent, sent early.
assert.deepEqual(
  placeAutopost({ amountCents: rent, txnDate: "2026-12-28" }, rent, [row("2026-12-01", rent, "2026-12-01", "manual")]),
  { post: true, periodMonth: "2027-01-01" },
);
// December part paid: the late payment tops December up.
assert.deepEqual(
  placeAutopost({ amountCents: 80000, txnDate: "2026-12-22" }, rent, [row("2026-12-01", 120000, "2026-12-03")]),
  { post: true, periodMonth: "2026-12-01" },
);
// The same email forwarded twice is recorded once.
assert.deepEqual(
  placeAutopost({ amountCents: rent, txnDate: "2027-01-02" }, rent, [row("2027-01-01", rent, "2027-01-02")]),
  { post: false, reason: "same_transfer_twice" },
);
// A hand entry of the same amount on the same day is not "the same transfer"; the month is just paid.
assert.deepEqual(
  placeAutopost({ amountCents: rent, txnDate: "2027-01-02" }, rent, [row("2027-01-01", rent, "2027-01-02", "manual")]),
  { post: false, reason: "month_already_paid" },
);
// Rent already written down by hand or from the bank for that month: a person decides.
assert.deepEqual(
  placeAutopost({ amountCents: rent, txnDate: "2027-01-05" }, rent, [row("2027-01-01", rent, "2027-01-01", "bank")]),
  { post: false, reason: "month_already_paid" },
);
// Late month, this month and next both already paid: a person decides.
assert.deepEqual(
  placeAutopost({ amountCents: rent, txnDate: "2026-12-28" }, rent, [row("2026-12-01", rent, "2026-12-01"), row("2027-01-01", rent, "2026-12-20")]),
  { post: false, reason: "month_already_paid" },
);
// Year turn on a late December payment that is next month's.
assert.equal(
  (placeAutopost({ amountCents: rent, txnDate: "2026-12-31" }, rent, [row("2026-12-01", rent, "2026-12-02")]) as { periodMonth: string }).periodMonth,
  "2027-01-01",
);

// The amount gate: one month's rent at most; never without a rent on the lease.
const ten = [{ tenancyId: "t1", rentCents: rent, tenantNames: ["Ava Lee"] }];
const e = { direction: "received", counterpartyName: "Ava Lee", txnDate: "2027-01-02" };
assert.equal(decideAutopost({ ...e, amountCents: rent }, ten).post, true);
assert.equal(decideAutopost({ ...e, amountCents: 50000 }, ten).post, true, "a part payment");
assert.deepEqual(decideAutopost({ ...e, amountCents: rent * 2 }, ten), { post: false, reason: "amount_out_of_range" }, "first and last, or two months: a person decides");
assert.deepEqual(decideAutopost({ ...e, amountCents: rent + 1 }, ten), { post: false, reason: "amount_out_of_range" });
assert.deepEqual(decideAutopost({ ...e, amountCents: rent }, [{ ...ten[0], rentCents: null }]), { post: false, reason: "rent_unknown" });

const route = readFileSync("app/api/inbound/asset/route.ts", "utf8");
assert.match(route, /if \(!ledgerErr && rentCents != null\) \{/, "an unread ledger leaves the capture waiting");
assert.match(route, /placement\.periodMonth\)/);
console.log("PASS test-s881d-etransfer-placement");
