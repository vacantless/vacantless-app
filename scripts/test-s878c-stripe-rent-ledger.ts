// S878c: a cleared Stripe rent debit becomes one rent ledger row.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDuplicateRow, rentRowFromPaidInvoice, torontoDate } from "../lib/stripe-rent-ledger";
import { paymentMethodLabel, PAYMENT_METHODS } from "../lib/payments";

const ids = { organizationId: "org-1", tenancyId: "ten-1" };
// Paid 2026-11-27 15:00 UTC (10:00 Toronto), line period starts 2026-12-01 05:00 UTC.
const paid = Date.UTC(2026, 10, 27, 15) / 1000;
const periodStart = Date.UTC(2026, 11, 1, 5) / 1000;
const inv = {
  id: "in_123",
  amount_paid: 500,
  currency: "cad",
  status_transitions: { paid_at: paid },
  lines: { data: [{ period: { start: periodStart } }] },
};
const row = rentRowFromPaidInvoice(inv, ids, 1);
assert.deepEqual(row, {
  organization_id: "org-1",
  tenancy_id: "ten-1",
  amount_cents: 500,
  method: "pad",
  source: "stripe",
  paid_on: "2026-11-27",
  period_month: "2026-12-01",
  reference: "in_123",
  note: "Bank debit through Stripe",
});

// Late evening UTC on the 1st is still the last day of the month in Toronto.
assert.equal(torontoDate(Date.UTC(2026, 11, 1, 3) / 1000), "2026-11-30");

// No line period: the month it was paid.
assert.equal(rentRowFromPaidInvoice({ ...inv, lines: null }, ids)?.period_month, "2026-11-01");
// No paid_at: falls back to the event time.
assert.equal(rentRowFromPaidInvoice({ ...inv, status_transitions: null }, ids, paid)?.paid_on, "2026-11-27");

// Nothing to record.
assert.equal(rentRowFromPaidInvoice({ ...inv, amount_paid: 0 }, ids), null);
assert.equal(rentRowFromPaidInvoice({ ...inv, id: "" }, ids), null);
assert.equal(rentRowFromPaidInvoice({ ...inv, currency: "usd" }, ids), null);
assert.equal(rentRowFromPaidInvoice(null, ids), null);
assert.equal(rentRowFromPaidInvoice({ ...inv, status_transitions: null, created: null }, ids, null), null);

assert.equal(isDuplicateRow({ code: "23505" }), true);
assert.equal(isDuplicateRow({ code: "42501" }), false);
assert.equal(isDuplicateRow(null), false);

assert.equal(paymentMethodLabel("pad"), "Bank debit");
assert.equal((PAYMENT_METHODS as readonly string[]).includes("pad"), false, "hand entry never offers pad");

const hook = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
assert.match(hook, /event\.type === "invoice\.paid" && tenancy\.organization_id/);
assert.match(hook, /if \(!isDuplicateRow\(res\.error\)\) mustSave\(res, "rent_payment"\)/);
const mig = readFileSync("supabase/migrations/0369_rent_payments_stripe.sql", "utf8");
assert.match(mig, /where source = 'stripe'/);

console.log("PASS test-s878c-stripe-rent-ledger");
