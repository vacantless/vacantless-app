// S881a: a settled Rotessa rent debit becomes one rent ledger row.
// Run: npx tsx scripts/test-s881a-rotessa-rent-ledger.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ROTESSA_RENT_LOOKBACK_DAYS,
  alreadyRecordedElsewhere,
  isApprovedRotessaTransaction,
  rentRowFromRotessaTransaction,
  rotessaRentRef,
} from "../lib/rotessa-rent-ledger";
import { ROTESSA_NSF_LOOKBACK_DAYS } from "../lib/rotessa-nsf";
import { normalizeTransaction } from "../lib/rotessa";
import { paymentMethodLabel } from "../lib/payments";

const ids = { organizationId: "org-1", tenancyId: "ten-1" };
const today = "2027-01-05";
const txn = normalizeTransaction({
  id: 778899,
  customer_id: 664477,
  amount: "2620.00",
  process_date: "2027-01-04",
  settlement_date: "2027-01-05",
  status: "Approved",
  status_reason: null,
});

assert.deepEqual(rentRowFromRotessaTransaction(txn, ids, today), {
  organization_id: "org-1",
  tenancy_id: "ten-1",
  amount_cents: 262000,
  method: "pad",
  source: "rotessa",
  paid_on: "2027-01-05",
  period_month: "2027-01-01",
  reference: "rotessa:778899",
  note: "Bank debit through Rotessa",
});

// Only a settled debit is rent received.
for (const status of ["Pending", "Future", "Declined", "Chargeback", "NSF", "", null]) {
  assert.equal(rentRowFromRotessaTransaction({ ...txn, status }, ids, today), null, `status ${status}`);
}
assert.equal(isApprovedRotessaTransaction({ status: " approved " }), true);

// The month is the month the debit ran in, even when it settles in the next.
const yearEnd = { ...txn, processDate: "2026-12-31", settlementDate: "2027-01-04" };
assert.equal(rentRowFromRotessaTransaction(yearEnd, ids, today)?.period_month, "2026-12-01");
assert.equal(rentRowFromRotessaTransaction(yearEnd, ids, today)?.paid_on, "2027-01-04");
// Rent due on the 1st that ran on the next business day is still that month.
assert.equal(rentRowFromRotessaTransaction({ ...txn, processDate: "2027-01-02", settlementDate: null }, ids, today)?.period_month, "2027-01-01");
// No settlement date: the process date is the paid date. Timestamps are read.
assert.equal(rentRowFromRotessaTransaction({ ...txn, settlementDate: null }, ids, today)?.paid_on, "2027-01-04");
assert.equal(rentRowFromRotessaTransaction({ ...txn, settlementDate: "2027-01-05T00:00:00.000-06:00" }, ids, today)?.paid_on, "2027-01-05");

// Nothing to record.
assert.equal(rentRowFromRotessaTransaction({ ...txn, id: null }, ids, today), null);
assert.equal(rentRowFromRotessaTransaction({ ...txn, id: "  " }, ids, today), null);
assert.equal(rentRowFromRotessaTransaction({ ...txn, amount: "0.00" }, ids, today), null);
assert.equal(rentRowFromRotessaTransaction({ ...txn, amount: "abc" }, ids, today), null);
assert.equal(rentRowFromRotessaTransaction({ ...txn, processDate: null, settlementDate: null }, ids, today), null);
assert.equal(rentRowFromRotessaTransaction({ ...txn, processDate: "2027-13-40", settlementDate: null }, ids, today), null);
// A date after today cannot have settled.
assert.equal(rentRowFromRotessaTransaction(txn, ids, "2027-01-04"), null);

assert.equal(rotessaRentRef(" 12345 "), "rotessa:12345");

// The same month and amount written by hand or from the bank is not doubled.
const row = rentRowFromRotessaTransaction(txn, ids, today)!;
assert.equal(alreadyRecordedElsewhere(row, []), false);
assert.equal(alreadyRecordedElsewhere(row, [{ amount_cents: 262000, period_month: "2027-01-01", source: "manual" }]), true);
assert.equal(alreadyRecordedElsewhere(row, [{ amount_cents: 262000, period_month: "2027-01-01", source: "bank" }]), true);
assert.equal(alreadyRecordedElsewhere(row, [{ amount_cents: 262000, period_month: "2026-12-01", source: "manual" }]), false, "another month");
assert.equal(alreadyRecordedElsewhere(row, [{ amount_cents: 100000, period_month: "2027-01-01", source: "manual" }]), false, "a part payment by hand");
assert.equal(alreadyRecordedElsewhere(row, [{ amount_cents: 262000, period_month: "2027-01-01", source: "rotessa" }]), false, "a second Rotessa debit is its own row");

// The read covers a full rent cycle; the NSF window stays two weeks.
assert.equal(ROTESSA_RENT_LOOKBACK_DAYS, 100, "a debit can be sent back for 90 days");
assert.equal(ROTESSA_NSF_LOOKBACK_DAYS, 14);
assert.equal(paymentMethodLabel("pad"), "Bank debit");

const server = readFileSync("lib/rotessa-nsf-server.ts", "utf8");
assert.match(server, /startDate: isoDaysAgo\(todayIso, ROTESSA_RENT_LOOKBACK_DAYS\)/);
assert.match(server, /if \(incurredOn < nsfSince\) continue;/, "old failures outside the NSF window add no charge and no email");
assert.match(server, /\.eq\("source", "rotessa"\)\s*\.eq\("reference", rotessaRentRef\(txn\.id\)\)/, "a returned debit takes out only our own row");
assert.match(server, /if \(error\.code === "23505"\) return "already";/);
const mig = readFileSync("supabase/migrations/0374_rent_payments_rotessa.sql", "utf8");
assert.match(mig, /'manual', 'bank', 'stripe', 'etransfer', 'rotessa'/);
assert.match(mig, /\(organization_id, reference\) where source = 'rotessa'/);
for (const f of ["app/dashboard/expenses/actions.ts", "app/dashboard/money/reconcile/actions.ts"]) {
  assert.match(readFileSync(f, "utf8"), /\.in\("source", \["rotessa", "stripe", "etransfer"\]\)/, `${f}: a bank deposit is not counted on top of a debit`);
}

console.log("PASS test-s881a-rotessa-rent-ledger");
