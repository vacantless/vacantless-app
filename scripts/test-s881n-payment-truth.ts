// S881n: the e-transfer reader gets the sender's name right, only a deposited
// notice records itself, a hand Confirm follows the same rules, and a Stripe
// refund takes the rent row out. Run: npx tsx scripts/test-s881n-payment-truth.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEtransferNotification, saysDeposited } from "../lib/etransfer-ingest";
import { autopostNote, decideAutopost, placeAutopost } from "../lib/etransfer-autopost";
import { refundedRentInvoiceId } from "../lib/stripe-rent-ledger";

const body = (line: string) => `Hi Noam,\n${line}\nAmount: $1,500.00 (CAD)\nDate: Dec 1, 2026\nReference Number: CA1abCDeFgh\nhttps://etransfer.interac.ca/abc\n`;
const ten = [{ tenancyId: "t1", rentCents: 150000, tenantNames: ["John Smith"] }];

// The bank's real subject line: the label is not part of the name.
const auto = parseEtransferNotification({
  subject: "Interac e-Transfer: Your money has been automatically deposited",
  textBody: body("JOHN SMITH sent you $1,500.00 (CAD) and the money has been automatically deposited into your bank account."),
})!;
assert.equal(auto.counterpartyName, "JOHN SMITH");
assert.equal(auto.deposited, true);
assert.equal(decideAutopost(auto, ten).post, true);

const pendingNotice = parseEtransferNotification({ subject: "Interac e-Transfer: JOHN SMITH sent you money.", textBody: body("JOHN SMITH sent you $1,500.00 (CAD).") })!;
assert.equal(pendingNotice.counterpartyName, "JOHN SMITH", "the subject's label is stripped");
assert.equal(pendingNotice.deposited, false);
assert.deepEqual(decideAutopost(pendingNotice, ten), { post: false, reason: "not_deposited" }, "sent is not received: a person decides");

const fwd = parseEtransferNotification({
  subject: "Fwd: Interac e-Transfer: JOHN SMITH sent you money.",
  textBody: "---------- Forwarded message ---------\nFrom: Interac e-Transfer <notify@payments.interac.ca>\nSubject: Interac e-Transfer: JOHN SMITH sent you money.\n\n" + body("JOHN SMITH sent you $1,500.00 (CAD)."),
})!;
assert.equal(fwd.counterpartyName, "JOHN SMITH");
const old = parseEtransferNotification({
  subject: "INTERAC e-Transfer: A money transfer from JOHN SMITH has been automatically deposited.",
  textBody: "Hi NOAM,\nJOHN SMITH has sent you $1,500.00 (CAD) and the money has been automatically deposited into your bank account.\nhttps://www.interac.ca\nDate: 2026-12-01",
})!;
assert.equal(old.counterpartyName, "JOHN SMITH");
assert.equal(old.deposited, true);
assert.equal(saysDeposited("L'argent a été déposé automatiquement"), true);
assert.equal(saysDeposited("JOHN sent you money. Deposit your money"), false);
// Older callers that pass no flag behave as before.
assert.equal(decideAutopost({ direction: "received", counterpartyName: "John Smith", amountCents: 150000, txnDate: "2027-01-02" }, ten).post, true);

// The repeat check reads the sender from either kind of note.
const auto1 = { amountCents: 75000, periodMonth: "2027-01-01", paidOn: "2027-01-02", source: "etransfer", note: autopostNote("AVA LEE") };
const hand1 = { ...auto1, note: "Recorded from a forwarded e-Transfer from AVA LEE" };
const noName = { ...auto1, note: "January rent (recorded from forwarded e-Transfer)" };
const again = { amountCents: 75000, txnDate: "2027-01-02", counterpartyName: "AVA LEE" };
for (const row of [auto1, hand1, noName]) assert.deepEqual(placeAutopost(again, 150000, [row]), { post: false, reason: "same_transfer_twice" });
assert.equal(placeAutopost({ ...again, counterpartyName: "SAM LEE" }, 150000, [hand1]).post, true, "a roommate's half still counts");

// Gate J: an advert for Autodeposit is not a deposit.
assert.equal(saysDeposited("Tip: with Autodeposit, money is automatically deposited into your account."), false);
assert.equal(saysDeposited("The money has been automatically deposited into your bank account."), true);
assert.equal(saysDeposited("Les fonds ont été automatiquement déposés dans votre compte."), true);
assert.equal(saysDeposited("Le montant a été déposé automatiquement."), true);

const confirm = readFileSync("app/dashboard/expenses/actions.ts", "utf8");
// Gate J3: a person pressing Confirm is never refused for a look-alike (a real second, equal payment).
assert.doesNotMatch(confirm, /same_transfer_twice/);
assert.match(confirm, /if \(placement\.post\) periodMonth = placement\.periodMonth;/);
assert.match(confirm, /period_month: periodMonth,\s*reference: null,\s*source: "etransfer",/);

// Stripe: a full refund names the invoice; a part refund does not.
assert.equal(refundedRentInvoiceId({ invoice: "in_1", amount: 150000, amount_refunded: 150000 }), "in_1");
assert.equal(refundedRentInvoiceId({ invoice: { id: "in_2" }, refunded: true }), "in_2");
assert.equal(refundedRentInvoiceId({ invoice: "in_1", amount: 150000, amount_refunded: 50000, refunded: false }), null);
assert.equal(refundedRentInvoiceId({ invoice: null, refunded: true }), null);
assert.equal(refundedRentInvoiceId(null), null);
const hook = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
assert.match(hook, /\.delete\(\)\.eq\("source", "stripe"\)\.eq\("reference", invoiceId\)/, "only our own row for that invoice");
// Gate J2: rent refunds arrive on the landlord's connected account, so they are handled before reconcileRent.
const branch = hook.slice(hook.indexOf("if (event.account) {"), hook.indexOf("const r = await reconcileRent(admin, event);"));
assert.match(branch, /event\.type === "charge\.refunded"[\s\S]*removeRefundedRent\(admin, stripe, event\)/);
assert.match(hook, /stripe\.charges\.retrieve\(charge\.id, \{\}, \{ stripeAccount: event\.account \}\)/, "a newer payload with no invoice is read again");
console.log("PASS test-s881n-payment-truth");
