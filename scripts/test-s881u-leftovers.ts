// S881u: the money and entry leftovers from the S881 gate.
// (1) A held bank notice closes with the hand-recorded e-Transfer it is about.
// (2) A disputed Stripe rent debit leaves and returns to the ledger.
// (3) The landlord can record a tenant's spoken OK to enter, and it says who wrote it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { heldNoticeFor } from "../lib/who-paid";
import { disputeRentAction, disputedChargeId } from "../lib/stripe-rent-ledger";
import { landlordRecordedEntryNote } from "../lib/visit-units";
import { entryBasis } from "../lib/entry-notice";

const pay = { tenancyId: "t1", amountCents: 150000, paidOn: "2027-01-02" };
const h = (over: Partial<{ id: string; amountCents: number; txnDate: string | null; suggestedTenancyId: string | null }>) => ({
  id: "c1", amountCents: 150000, txnDate: "2027-01-01", suggestedTenancyId: null, ...over,
});
assert.equal(heldNoticeFor(pay, [h({})]), "c1");
assert.equal(heldNoticeFor(pay, [h({ suggestedTenancyId: "t1" })]), "c1");
assert.equal(heldNoticeFor(pay, [h({ suggestedTenancyId: "t2" })]), null, "suggested for another lease");
assert.equal(heldNoticeFor(pay, [h({ amountCents: 149900 })]), null, "another amount");
assert.equal(heldNoticeFor(pay, [h({ txnDate: "2026-12-28" })]), null, "too far apart");
assert.equal(heldNoticeFor(pay, [h({ txnDate: "2026-12-30" })]), "c1", "across the year end");
assert.equal(heldNoticeFor(pay, [h({}), h({ id: "c2" })]), null, "two candidates: a person decides");
assert.equal(heldNoticeFor({ ...pay, paidOn: null }, [h({})]), null);
const act = readFileSync("app/dashboard/rent/who-paid/actions.ts", "utf8");
assert.match(act, /check\.value\.method === "e_transfer"/, "only an e-Transfer closes a bank notice");
assert.match(act, /status: "confirmed", rent_payment_id: saved\.id/);
assert.match(act, /\.eq\("id", heldId\)\s*\.eq\("status", "pending"\)/, "never closes one already handled");

assert.equal(disputeRentAction("charge.dispute.funds_withdrawn"), "remove");
assert.equal(disputeRentAction("charge.dispute.funds_reinstated"), "restore");
for (const t of ["charge.dispute.created", "charge.dispute.closed", "charge.dispute.updated", "invoice.paid", null]) assert.equal(disputeRentAction(t), null);
assert.equal(disputedChargeId({ charge: "ch_1" }), "ch_1");
assert.equal(disputedChargeId({ charge: { id: "ch_2" } }), "ch_2");
assert.equal(disputedChargeId({ charge: null }), null);
assert.equal(disputedChargeId(null), null);
const hook = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
const branch = hook.slice(hook.indexOf("if (event.account) {"), hook.indexOf("const r = await reconcileRent(admin, event);"));
assert.match(branch, /disputeRentAction\(event\.type\)[\s\S]*applyRentDispute\(admin, stripe, event\)/, "handled with the landlord's own account events");
assert.match(hook, /isDuplicateRow\(res\.error\)\) return \{ action, changed: 0, reason: "already_there" \}/, "a restore never doubles the row");

const note = landlordRecordedEntryNote(null, "2027-01-05");
assert.equal(note, "Recorded by the landlord on 2027-01-05: the tenant said it is OK to enter while they are out.");
assert.equal(landlordRecordedEntryNote("Dog in the back room.", "2027-01-05"), `Dog in the back room. ${note}`);
assert.equal(landlordRecordedEntryNote(note, "2027-01-09"), note, "not written twice");
assert.ok(landlordRecordedEntryNote("x".repeat(600), "2027-01-05").length <= 500);
// It counts as the tenant's yes for the trade's wording, as a tick on the tenant's own page does.
assert.equal(entryBasis({ validNoticeCoversWindow: false, entryOk: true, moveAskedAt: null, moveAnswer: null }), "consent");
const save = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
assert.match(save, /formData\.get\(`told_\$\{id\}`\) === "1" && \(row as \{ entry_ok: boolean \| null \}\)\.entry_ok !== true/);
assert.match(readFileSync("app/dashboard/maintenance/building-visit-panel.tsx", "utf8"), /name=\{`told_\$\{u\.id\}`\}/);
console.log("PASS test-s881u-leftovers");
